import type { Prisma, TaskStatus } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";
import { recordWorkflowEvent } from "../../shared/workflow-events";
import type { CreateTaskInput } from "./task.types";
import { assertTaskTransition } from "./task-workflow";

type Actor = { id: string; roles: string[] };

const elevatedRoles = ["CEO", "ADMIN"];
const projectRoles = ["PROJECT_MANAGER", "TEAM_LEAD"];

function isElevated(actor: Actor): boolean {
  return actor.roles.some((role) => elevatedRoles.includes(role));
}

function projectMemberFilter(actor: Actor): Prisma.TaskWhereInput {
  return { project: { members: { some: { userId: actor.id } } } };
}

export async function listTasks(projectId: string | undefined, actor: Actor) {
  const where: Prisma.TaskWhereInput = isElevated(actor)
    ? {}
    : actor.roles.includes("DEVELOPER")
      ? { assigneeId: actor.id }
      : actor.roles.includes("QA_ENGINEER")
        ? {
            AND: [
              projectMemberFilter(actor),
              { status: { in: ["QA_PENDING", "QA_TESTING", "BUG_REPORTED", "QA_APPROVED"] } },
            ],
          }
        : actor.roles.some((role) => projectRoles.includes(role))
          ? projectMemberFilter(actor)
          : { assigneeId: actor.id };

  if (projectId) {
    where.AND = [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), { projectId }];
  }

  return prisma.task.findMany({
    where,
    include: {
      project: { select: { id: true, name: true, code: true } },
      assignee: { select: { id: true, name: true } },
      creator: { select: { id: true, name: true } },
    },
    orderBy: { updatedAt: "desc" },
  });
}

async function getAccessibleTask(id: string, actor: Actor) {
  const task = await prisma.task.findUnique({
    where: { id },
    include: { project: { select: { members: { select: { userId: true } } } } },
  });
  if (!task) throw new HttpError(404, "Task not found");

  const isProjectMember = task.project.members.some((member) => member.userId === actor.id);
  const canAccess = isElevated(actor)
    || (actor.roles.includes("DEVELOPER") && task.assigneeId === actor.id)
    || (isProjectMember && actor.roles.some((role) => [...projectRoles, "QA_ENGINEER"].includes(role)));
  if (!canAccess) throw new HttpError(403, "You do not have access to this task");
  return task;
}

async function assertProjectMember(projectId: string, userId: string) {
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
  });
  if (!member) throw new HttpError(400, "The assignee must be a member of the project");
}

async function assertDeveloper(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { status: true, roles: { select: { role: { select: { name: true } } } } },
  });
  if (!user || user.status !== "ACTIVE" || !user.roles.some(({ role }) => role.name === "DEVELOPER")) {
    throw new HttpError(400, "The assignee must be an active developer");
  }
}

export async function createTask(input: CreateTaskInput, actor: Actor) {
  if (!isElevated(actor)) {
    const projectMember = await prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId: input.projectId, userId: actor.id } },
    });
    if (!projectMember || !actor.roles.some((role) => projectRoles.includes(role))) {
      throw new HttpError(403, "You can only create tasks in projects you manage");
    }
  }

  if (input.assigneeId) {
    await assertProjectMember(input.projectId, input.assigneeId);
    await assertDeveloper(input.assigneeId);
  }

  return prisma.$transaction(async (tx) => {
    const task = await tx.task.create({
      data: {
        ...input,
        creatorId: actor.id,
        status: input.assigneeId ? "ASSIGNED" : "TODO",
      },
    });
    if (input.assigneeId) {
      await tx.taskAssignment.create({
        data: { taskId: task.id, userId: input.assigneeId, assignedById: actor.id },
      });
    }
    const audit = await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "TASK_CREATED",
        entityType: "Task",
        entityId: task.id,
        metadata: { initialStatus: task.status },
      },
    });
    await recordWorkflowEvent(tx, {
      eventType: "TASK_CREATED",
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        userId: task.assigneeId ?? actor.id,
        projectId: task.projectId,
        entityType: "Task",
        entityId: task.id,
        title: "Task created",
        notificationBody: task.title,
      },
    });
    return task;
  });
}

export async function updateTask(id: string, data: Prisma.TaskUncheckedUpdateInput, actor: Actor) {
  const task = await getAccessibleTask(id, actor);
  const fields = Object.keys(data);
  if (actor.roles.includes("DEVELOPER")) {
    if (task.assigneeId !== actor.id || fields.some((field) => !["description", "dueDate"].includes(field))) {
      throw new HttpError(403, "Developers may only edit the description or due date of their assigned tasks");
    }
  }

  if (data.assigneeId !== undefined) {
    if (!actor.roles.some((role) => [...projectRoles, ...elevatedRoles].includes(role))) {
      throw new HttpError(403, "Only a project manager or team lead can reassign tasks");
    }
    if (typeof data.assigneeId === "string") {
      await assertProjectMember(task.projectId, data.assigneeId);
      await assertDeveloper(data.assigneeId);
    }
  }

  const status: TaskStatus | undefined = data.assigneeId && task.status === "TODO"
    ? "ASSIGNED"
    : data.assigneeId === null && task.status === "ASSIGNED"
      ? "TODO"
      : undefined;
  return prisma.$transaction(async (tx) => {
    const updated = await tx.task.update({
      where: { id },
      data: { ...data, ...(status ? { status } : {}) },
    });
    if (data.assigneeId !== undefined && data.assigneeId !== task.assigneeId) {
      if (task.assigneeId) {
        await tx.taskAssignment.updateMany({
          where: { taskId: id, userId: task.assigneeId, unassignedAt: null },
          data: { unassignedAt: new Date() },
        });
      }
      if (typeof data.assigneeId === "string") {
        await tx.taskAssignment.create({
          data: { taskId: id, userId: data.assigneeId, assignedById: actor.id },
        });
      }
    }
    if (status || (data.assigneeId !== undefined && data.assigneeId !== task.assigneeId)) {
      const audit = await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: status ? `TASK_STATUS_${status}` : "TASK_ASSIGNED",
          entityType: "Task",
          entityId: id,
          metadata: { from: task.status, ...(status ? { to: status } : {}) },
        },
      });
      await recordWorkflowEvent(tx, {
        eventType: status ? `TASK_STATUS_${status}` : "TASK_ASSIGNED",
        idempotencyKey: `audit:${audit.id}`,
        payload: {
          userId: typeof data.assigneeId === "string" ? data.assigneeId : task.assigneeId ?? task.creatorId,
          projectId: task.projectId,
          entityType: "Task",
          entityId: id,
          title: status ? "Task status changed" : "Task assignment changed",
          notificationBody: task.title,
        },
      });
    }
    return updated;
  });
}

export async function transitionTask(id: string, next: TaskStatus, actor: Actor) {
  const task = await getAccessibleTask(id, actor);
  assertTaskTransition(task.status, next, task.assigneeId, actor);
  if (next === "IN_PROGRESS") {
    const pendingDependencies = await prisma.taskDependency.findMany({
      where: { taskId: id, dependsOnTask: { status: { not: "COMPLETED" } } },
      select: { dependsOnTask: { select: { title: true } } },
    });
    if (pendingDependencies.length > 0) {
      throw new HttpError(409, "Complete all prerequisite tasks before starting this task");
    }
  }
  if (next === "COMPLETED") {
    const releaseApproval = await prisma.approvalRequest.findFirst({
      where: { requestType: "RELEASE", relatedEntityType: "Task", relatedEntityId: id, status: "APPROVED" },
      select: { id: true },
    });
    if (!releaseApproval) throw new HttpError(409, "An approved release request is required before completing this task");
  }

  return prisma.$transaction(async (tx) => {
    const result = await tx.task.updateMany({
      where: { id, status: task.status },
      data: { status: next },
    });
    if (result.count !== 1) {
      throw new HttpError(409, "Task changed while this transition was being applied; reload and try again");
    }
    const audit = await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `TASK_STATUS_${next}`,
        entityType: "Task",
        entityId: id,
        metadata: { from: task.status, to: next },
      },
    });
    await recordWorkflowEvent(tx, {
      eventType: `TASK_STATUS_${next}`,
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        userId: task.assigneeId ?? task.creatorId,
        projectId: task.projectId,
        entityType: "Task",
        entityId: id,
        title: "Task status changed",
        notificationBody: `${task.title}: ${task.status} to ${next}`,
      },
    });
    return tx.task.findUniqueOrThrow({ where: { id } });
  });
}

export async function listTaskComments(id: string, actor: Actor) {
  await getAccessibleTask(id, actor);
  return prisma.taskComment.findMany({
    where: { taskId: id },
    include: { author: { select: { id: true, name: true } } },
    orderBy: { createdAt: "asc" },
  });
}

export async function addTaskComment(id: string, body: string, actor: Actor) {
  await getAccessibleTask(id, actor);
  return prisma.$transaction(async (tx) => {
    const comment = await tx.taskComment.create({ data: { taskId: id, authorId: actor.id, body } });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "TASK_COMMENT_ADDED", entityType: "Task", entityId: id },
    });
    return comment;
  });
}

export async function listTaskDependencies(id: string, actor: Actor) {
  await getAccessibleTask(id, actor);
  return prisma.taskDependency.findMany({
    where: { taskId: id },
    include: { dependsOnTask: { select: { id: true, title: true, status: true } } },
  });
}

export async function addTaskDependency(id: string, dependsOnId: string, actor: Actor) {
  if (!actor.roles.some((role) => [...projectRoles, ...elevatedRoles].includes(role))) {
    throw new HttpError(403, "Only a project manager or team lead can manage task dependencies");
  }
  const [task, dependency] = await Promise.all([
    getAccessibleTask(id, actor),
    getAccessibleTask(dependsOnId, actor),
  ]);
  if (id === dependsOnId) throw new HttpError(400, "A task cannot depend on itself");
  if (task.projectId !== dependency.projectId) {
    throw new HttpError(400, "Task dependencies must belong to the same project");
  }

  const edges = await prisma.taskDependency.findMany({
    where: { task: { projectId: task.projectId } },
    select: { taskId: true, dependsOnId: true },
  });
  const graph = new Map<string, string[]>();
  for (const edge of edges) graph.set(edge.taskId, [...(graph.get(edge.taskId) ?? []), edge.dependsOnId]);
  const pending = [dependsOnId];
  const visited = new Set<string>();
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current) continue;
    if (current === id) throw new HttpError(409, "This dependency would create a cycle");
    if (visited.has(current)) continue;
    visited.add(current);
    pending.push(...(graph.get(current) ?? []));
  }

  return prisma.taskDependency.create({ data: { taskId: id, dependsOnId } });
}

export async function removeTaskDependency(id: string, dependsOnId: string, actor: Actor) {
  if (!actor.roles.some((role) => [...projectRoles, ...elevatedRoles].includes(role))) {
    throw new HttpError(403, "Only a project manager or team lead can manage task dependencies");
  }
  await getAccessibleTask(id, actor);
  return prisma.taskDependency.delete({ where: { taskId_dependsOnId: { taskId: id, dependsOnId } } });
}

export async function deleteTask(id: string, actor: Actor) {
  const task = await getAccessibleTask(id, actor);
  if (!isElevated(actor) && !actor.roles.some((role) => projectRoles.includes(role))) {
    throw new HttpError(403, "Only a project manager or team lead can delete tasks");
  }
  if (task.status !== "TODO" && task.status !== "ASSIGNED") {
    throw new HttpError(409, "Only tasks that have not started can be deleted");
  }
  return prisma.$transaction(async (tx) => {
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "TASK_DELETED", entityType: "Task", entityId: id },
    });
    return tx.task.delete({ where: { id } });
  });
}
