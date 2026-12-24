import type { Prisma, TaskStatus } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";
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
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "TASK_CREATED",
        entityType: "Task",
        entityId: task.id,
        metadata: { initialStatus: task.status },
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
    if (status) {
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: `TASK_STATUS_${status}`,
          entityType: "Task",
          entityId: id,
          metadata: { from: task.status, to: status },
        },
      });
    }
    return updated;
  });
}

export async function transitionTask(id: string, next: TaskStatus, actor: Actor) {
  const task = await getAccessibleTask(id, actor);
  assertTaskTransition(task.status, next, task.assigneeId, actor);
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
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `TASK_STATUS_${next}`,
        entityType: "Task",
        entityId: id,
        metadata: { from: task.status, to: next },
      },
    });
    return tx.task.findUniqueOrThrow({ where: { id } });
  });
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
