import { Prisma, type TaskStatus } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";
import { recordWorkflowEvent } from "../../shared/workflow-events";
import type { CreateTaskInput } from "./task.types";
import { assertTaskTransition } from "./task-workflow";

type Actor = { id: string; roles: string[]; permissions?: string[] };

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
  if (input.milestoneId) {
    const milestone = await prisma.milestone.findFirst({
      where: { id: input.milestoneId, projectId: input.projectId },
      select: { id: true },
    });
    if (!milestone) throw new HttpError(400, "The milestone must belong to the selected project");
  }

  if (input.sourceKey) {
    const existing = await prisma.task.findUnique({ where: { sourceKey: input.sourceKey } });
    if (existing) {
      if (existing.creatorId !== actor.id || existing.projectId !== input.projectId || existing.title !== input.title) {
        throw new HttpError(409, "Task idempotency key was already used for a different task");
      }
      return existing;
    }
  }

  try {
    return await prisma.$transaction(async (tx) => {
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
  } catch (error) {
    if (input.sourceKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const raced = await prisma.task.findUnique({ where: { sourceKey: input.sourceKey } });
      if (raced && raced.creatorId === actor.id && raced.projectId === input.projectId && raced.title === input.title) {
        return raced;
      }
      if (raced) throw new HttpError(409, "Task idempotency key was already used for a different task");
    }
    throw error;
  }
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

export async function listAssignmentCandidates(projectId: string, actor: Actor) {
  if (!projectId.trim()) throw new HttpError(400, "A project ID is required");
  if (!isElevated(actor) && !actor.roles.some((role) => projectRoles.includes(role))) {
    throw new HttpError(403, "Only project managers and team leads can view assignment candidates");
  }

  const project = await prisma.project.findFirst({
    where: {
      id: projectId,
      ...(isElevated(actor) ? {} : { members: { some: { userId: actor.id } } }),
    },
    select: { id: true },
  });
  if (!project) throw new HttpError(404, "Project not found");

  const developers = await prisma.user.findMany({
    where: {
      status: "ACTIVE",
      roles: { some: { role: { name: "DEVELOPER" } } },
      employee: { is: { employmentStatus: "ACTIVE" } },
    },
    select: {
      id: true,
      name: true,
      employee: {
        select: {
          skills: { select: { skill: { select: { name: true } } } },
        },
      },
      assignedTasks: {
        where: { status: { notIn: ["COMPLETED", "CANCELLED"] } },
        select: { id: true },
      },
    },
    orderBy: { name: "asc" },
  });

  return developers.map((developer) => ({
    userId: developer.id,
    name: developer.name,
    skills: [...new Set(developer.employee?.skills.map(({ skill }) => skill.name) ?? [])],
    activeTaskCount: developer.assignedTasks.length,
  }));
}

export async function assignApprovedWorkflowBatch(runId: string, approvalId: string, actor: Actor) {
  return prisma.$transaction((tx) => assignApprovedWorkflowBatchInTransaction(tx, runId, approvalId, actor));
}

export async function assignApprovedWorkflowBatchInTransaction(
  tx: Prisma.TransactionClient,
  runId: string,
  approvalId: string,
  actor: Actor,
) {
  const run = await tx.workflowRun.findUnique({
    where: { id: runId },
    select: { createdById: true, entityType: true, status: true, state: true },
  });
  if (
    !run
    || run.entityType !== "AI_WORKFLOW"
    || (run.createdById !== actor.id && !isElevated(actor))
  ) {
    throw new HttpError(404, "AI workflow not found");
  }
  if (run.status !== "RUNNING") throw new HttpError(409, "AI workflow is not ready to apply assignments");
  if (actor.permissions && !actor.permissions.includes("tasks:assign")) {
    throw new HttpError(403, "Permission required: tasks:assign");
  }

  const approval = await tx.approvalRequest.findUnique({ where: { id: approvalId } });
  if (
    !approval
    || approval.relatedEntityType !== "WorkflowRun"
    || approval.relatedEntityId !== runId
    || approval.requestedBy !== run.createdById
    || approval.requestType !== "RESOURCE_ALLOCATION"
    || approval.requiredRole !== "HR_MANAGER"
    || approval.status !== "APPROVED"
    || !approval.reviewedBy
  ) {
    throw new HttpError(409, "An approved HR resource-allocation request is required");
  }
  if (!approval.requestData || typeof approval.requestData !== "object" || Array.isArray(approval.requestData)) {
    throw new HttpError(409, "The approved assignment batch is invalid");
  }

  const requestData = approval.requestData as Prisma.JsonObject;
  const projectId = requestData.projectId;
  const rawAssignments = requestData.assignments;
  if (
    requestData.allocationScope !== "PROJECT_BATCH"
    || typeof projectId !== "string"
    || !Array.isArray(rawAssignments)
    || rawAssignments.length === 0
    || rawAssignments.length > 100
  ) {
    throw new HttpError(409, "The approved assignment batch is invalid");
  }

  const assignments = rawAssignments.map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new HttpError(409, "The approved assignment batch is invalid");
    }
    const item = raw as Prisma.JsonObject;
    if (typeof item.taskId !== "string" || typeof item.assigneeId !== "string") {
      throw new HttpError(409, "The approved assignment batch is invalid");
    }
    return { taskId: item.taskId, assigneeId: item.assigneeId };
  });
  if (new Set(assignments.map(({ taskId }) => taskId)).size !== assignments.length) {
    throw new HttpError(409, "The approved assignment batch contains duplicate tasks");
  }

  if (approval.appliedAt) {
    return { projectId, applied: true, assignments };
  }

  if (!isElevated(actor) && !actor.roles.some((role) => projectRoles.includes(role))) {
    throw new HttpError(403, "Only project managers and team leads can apply task assignments");
  }
  const project = await tx.project.findUnique({
    where: { id: projectId },
    select: { id: true, members: { where: { userId: actor.id }, select: { userId: true } } },
  });
  if (!project || (!isElevated(actor) && project.members.length === 0)) {
    throw new HttpError(404, "Project not found");
  }

  for (const assignment of assignments) {
    const developer = await tx.user.findFirst({
      where: {
        id: assignment.assigneeId,
        status: "ACTIVE",
        roles: { some: { role: { name: "DEVELOPER" } } },
        employee: { is: { employmentStatus: "ACTIVE" } },
      },
      select: { id: true },
    });
    if (!developer) throw new HttpError(409, "An approved assignee is no longer an active developer");

    const task = await tx.task.findFirst({
      where: { id: assignment.taskId, projectId, status: "TODO", assigneeId: null },
      select: { id: true, title: true },
    });
    if (!task) throw new HttpError(409, "A task in the approved batch is no longer unassigned");

    await tx.projectMember.upsert({
      where: { projectId_userId: { projectId, userId: assignment.assigneeId } },
      create: { projectId, userId: assignment.assigneeId },
      update: {},
    });
    const updated = await tx.task.updateMany({
      where: { id: assignment.taskId, projectId, status: "TODO", assigneeId: null },
      data: { assigneeId: assignment.assigneeId, status: "ASSIGNED" },
    });
    if (updated.count !== 1) {
      throw new HttpError(409, "A task changed while the approved assignment batch was being applied");
    }
    await tx.taskAssignment.create({
      data: { taskId: assignment.taskId, userId: assignment.assigneeId, assignedById: actor.id },
    });
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "TASK_ASSIGNED",
        entityType: "Task",
        entityId: assignment.taskId,
        metadata: { source: "AI_WORKFLOW", workflowRunId: runId, approvalId },
      },
    });
    await recordWorkflowEvent(tx, {
      eventType: "TASK_ASSIGNED",
      idempotencyKey: `approval:${approvalId}:task:${assignment.taskId}:assigned`,
      workflowRunId: runId,
      payload: {
        userId: assignment.assigneeId,
        roleAudience: ["TEAM_LEAD"],
        projectId,
        entityType: "Task",
        entityId: assignment.taskId,
        title: "Task assigned",
        notificationBody: task.title,
      },
    });
  }

  const applied = await tx.approvalRequest.updateMany({
    where: { id: approvalId, status: "APPROVED", appliedAt: null },
    data: { appliedAt: new Date() },
  });
  if (applied.count !== 1) throw new HttpError(409, "The approved assignment batch was applied concurrently");

  const projectTasks = await tx.task.findMany({
    where: { projectId },
    select: { id: true, title: true, status: true, assigneeId: true },
    orderBy: { createdAt: "asc" },
  });
  const rawState = run.state;
  const workflowState: Prisma.JsonObject = (
    rawState && typeof rawState === "object" && !Array.isArray(rawState)
      ? { ...(rawState as Prisma.JsonObject) }
      : {}
  );
  const rawDelivery = workflowState.delivery;
  const delivery: Prisma.JsonObject = (
    rawDelivery && typeof rawDelivery === "object" && !Array.isArray(rawDelivery)
      ? { ...(rawDelivery as Prisma.JsonObject) }
      : {}
  );
  const unassigned = projectTasks.filter((task) => task.status === "TODO" && task.assigneeId === null);
  delivery.total_tasks = projectTasks.length;
  delivery.completed_tasks = projectTasks.filter((task) => task.status === "COMPLETED").length;
  delivery.cancelled_tasks = projectTasks.filter((task) => task.status === "CANCELLED").length;
  delivery.tasks = projectTasks.map((task) => ({
    id: task.id,
    title: task.title,
    status: task.status,
    assigneeId: task.assigneeId,
  }));
  delivery.all_tasks_terminal = projectTasks.every((task) => ["COMPLETED", "CANCELLED"].includes(task.status));
  delivery.phase = unassigned.length > 0 ? "awaiting_workforce" : "awaiting_task_work";
  delivery.next_action = unassigned.length > 0
    ? "No eligible developer was available for every remaining task."
    : "Developer work, Team Lead review, and QA continue through their role workflows.";
  delivery.availability_data_included = false;
  if (unassigned.length > 0) {
    delivery.unassigned_task_ids = unassigned.map(({ id }) => id);
  } else {
    delete delivery.unassigned_task_ids;
  }
  delete delivery.recommended_assignments;
  workflowState.delivery = delivery;
  const rawOutput = workflowState.output;
  const output: Prisma.JsonObject = (
    rawOutput && typeof rawOutput === "object" && !Array.isArray(rawOutput)
      ? { ...(rawOutput as Prisma.JsonObject) }
      : {}
  );
  output.delivery = delivery;
  workflowState.output = output;
  await tx.workflowRun.update({
    where: { id: runId },
    data: {
      state: workflowState as Prisma.InputJsonValue,
      outputData: output as Prisma.InputJsonValue,
      currentStep: unassigned.length > 0 ? "delivery_waiting_workforce" : "delivery_waiting_tasks",
    },
  });
  return { projectId, applied: true, assignments };
}

export async function transitionTask(id: string, next: TaskStatus, actor: Actor) {
  const task = await getAccessibleTask(id, actor);
  assertTaskTransition(task.status, next, task.assigneeId, actor);
  if (next === "IN_PROGRESS" && task.status !== "REVIEW") {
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
      where: {
        requestType: "RELEASE",
        status: "APPROVED",
        OR: [
          { relatedEntityType: "Task", relatedEntityId: id },
          {
            relatedEntityType: "WorkflowRun",
            AND: [
              { requestData: { path: ["releaseScope"], equals: "TASK" } },
              { requestData: { path: ["taskId"], equals: id } },
            ],
          },
        ],
      },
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

  try {
    return await prisma.taskDependency.create({ data: { taskId: id, dependsOnId } });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.taskDependency.findUnique({
        where: { taskId_dependsOnId: { taskId: id, dependsOnId } },
      });
      if (existing) return existing;
    }
    throw error;
  }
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
