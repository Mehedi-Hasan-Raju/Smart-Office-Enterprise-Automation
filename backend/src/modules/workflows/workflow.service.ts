import { Prisma, WorkflowStatus, WorkflowStepStatus } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";
import { recordWorkflowEvent } from "../../shared/workflow-events";

type Actor = { id: string; roles: string[] };
type EntityType = "Project" | "Task" | "LeaveRequest" | "Expense" | "Invoice";

const elevatedRoles = ["CEO", "ADMIN"];
const canManage = (actor: Actor) => actor.roles.some((role) => elevatedRoles.includes(role));

async function assertEntityAccess(entityType: EntityType, entityId: string, actor: Actor) {
  if (actor.roles.some((role) => elevatedRoles.includes(role))) return;
  if (entityType === "Project" || entityType === "Task") {
    const projectId = entityType === "Project"
      ? entityId
      : (await prisma.task.findUnique({ where: { id: entityId }, select: { projectId: true } }))?.projectId;
    if (!projectId) throw new HttpError(404, `${entityType} not found`);
    const membership = await prisma.projectMember.findUnique({
      where: { projectId_userId: { projectId, userId: actor.id } },
      select: { projectId: true },
    });
    if (!membership) throw new HttpError(404, `${entityType} not found`);
    return;
  }
  if (entityType === "LeaveRequest") {
    const leave = await prisma.leaveRequest.findFirst({
      where: { id: entityId, employee: { userId: actor.id } },
      select: { id: true },
    });
    if (leave) return;
  } else if (entityType === "Expense") {
    const expense = await prisma.expense.findFirst({
      where: { id: entityId, submittedById: actor.id },
      select: { id: true },
    });
    if (expense) return;
  } else if (entityType === "Invoice" && canManage(actor)) {
    const invoice = await prisma.invoice.findUnique({ where: { id: entityId }, select: { id: true } });
    if (invoice) return;
  }
  throw new HttpError(404, `${entityType} not found`);
}

async function getAccessibleRun(id: string, actor: Actor) {
  const run = await prisma.workflowRun.findUnique({
    where: { id },
    include: { workflow: true, steps: { orderBy: { stepKey: "asc" } } },
  });
  if (!run || (run.createdById !== actor.id && !canManage(actor))) {
    throw new HttpError(404, "Workflow run not found");
  }
  return run;
}

export function listWorkflows() {
  return prisma.workflow.findMany({ orderBy: [{ name: "asc" }, { version: "desc" }] });
}

export async function createWorkflow(input: { name: string; version: number }, actor: Actor) {
  if (!actor.roles.some((role) => ["CEO", "ADMIN", "PROJECT_MANAGER"].includes(role))) {
    throw new HttpError(403, "Workflow management permission is required");
  }
  return prisma.$transaction(async (tx) => {
    const workflow = await tx.workflow.create({ data: input });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "WORKFLOW_CREATED", entityType: "Workflow", entityId: workflow.id },
    });
    return workflow;
  });
}

export async function listRuns(actor: Actor) {
  return prisma.workflowRun.findMany({
    where: canManage(actor) ? undefined : { createdById: actor.id },
    include: { workflow: true, steps: { orderBy: { stepKey: "asc" } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

export async function createRun(
  workflowId: string,
  idempotencyKey: string,
  input: { entityType: EntityType; entityId: string; state: Record<string, Prisma.JsonValue> },
  actor: Actor,
) {
  const existing = await prisma.workflowRun.findUnique({ where: { idempotencyKey } });
  if (existing) {
    if (existing.workflowId !== workflowId || existing.entityType !== input.entityType ||
        existing.entityId !== input.entityId || existing.createdById !== actor.id) {
      throw new HttpError(409, "Idempotency key was already used for a different workflow run");
    }
    return existing;
  }
  const workflow = await prisma.workflow.findUnique({ where: { id: workflowId } });
  if (!workflow?.isActive) throw new HttpError(404, "Active workflow not found");
  await assertEntityAccess(input.entityType, input.entityId, actor);

  try {
    return await prisma.$transaction(async (tx) => {
      const run = await tx.workflowRun.create({
        data: {
          workflowId,
          entityType: input.entityType,
          entityId: input.entityId,
          state: input.state as Prisma.InputJsonValue,
          idempotencyKey,
          createdById: actor.id,
        },
      });
      await tx.auditLog.create({
        data: { actorId: actor.id, action: "WORKFLOW_RUN_STARTED", entityType: "WorkflowRun", entityId: run.id },
      });
      await recordWorkflowEvent(tx, {
        eventType: "WORKFLOW_RUN_STARTED",
        idempotencyKey: `${idempotencyKey}:started`,
        workflowRunId: run.id,
        payload: {
          userId: actor.id,
          entityType: input.entityType,
          entityId: input.entityId,
          title: "Workflow started",
          notificationBody: `${workflow.name} has started.`,
        },
      });
      return run;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const raced = await prisma.workflowRun.findUnique({ where: { idempotencyKey } });
      if (raced && raced.workflowId === workflowId && raced.entityType === input.entityType &&
          raced.entityId === input.entityId && raced.createdById === actor.id) return raced;
      if (raced) throw new HttpError(409, "Idempotency key was already used for a different workflow run");
    }
    throw error;
  }
}

export async function updateStep(
  id: string,
  input: {
    stepKey: string;
    status: WorkflowStepStatus;
    input?: Record<string, Prisma.JsonValue>;
    output?: Record<string, Prisma.JsonValue>;
    error?: string;
  },
  actor: Actor,
) {
  const run = await getAccessibleRun(id, actor);
  if (run.status !== WorkflowStatus.RUNNING) throw new HttpError(409, "Workflow run is not active");
  return prisma.$transaction(async (tx) => {
    const previous = await tx.workflowStep.findUnique({
      where: { workflowRunId_stepKey: { workflowRunId: id, stepKey: input.stepKey } },
      select: { attempts: true, status: true },
    });
    if (previous?.status === WorkflowStepStatus.COMPLETED || previous?.status === WorkflowStepStatus.SKIPPED) {
      throw new HttpError(409, "A completed workflow step cannot be changed");
    }
    const step = await tx.workflowStep.upsert({
      where: { workflowRunId_stepKey: { workflowRunId: id, stepKey: input.stepKey } },
      create: {
        workflowRunId: id,
        stepKey: input.stepKey,
        status: input.status,
        input: input.input as Prisma.InputJsonValue | undefined,
        output: input.output as Prisma.InputJsonValue | undefined,
        error: input.error,
        attempts: input.status === WorkflowStepStatus.RUNNING ? 1 : 0,
        startedAt: input.status === WorkflowStepStatus.RUNNING ? new Date() : undefined,
        completedAt: input.status === WorkflowStepStatus.COMPLETED || input.status === WorkflowStepStatus.SKIPPED
          ? new Date()
          : undefined,
      },
      update: {
        status: input.status,
        input: input.input as Prisma.InputJsonValue | undefined,
        output: input.output as Prisma.InputJsonValue | undefined,
        error: input.error,
        attempts: input.status === WorkflowStepStatus.RUNNING ? { increment: 1 } : undefined,
        startedAt: input.status === WorkflowStepStatus.RUNNING ? new Date() : undefined,
        completedAt: input.status === WorkflowStepStatus.COMPLETED || input.status === WorkflowStepStatus.SKIPPED
          ? new Date()
          : null,
      },
    });
    const nextStatus = input.status === WorkflowStepStatus.FAILED
      ? WorkflowStatus.FAILED
      : input.status === WorkflowStepStatus.WAITING_APPROVAL
        ? WorkflowStatus.WAITING_APPROVAL
        : WorkflowStatus.RUNNING;
    await tx.workflowRun.update({ where: { id }, data: { status: nextStatus, completedAt: null } });
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `WORKFLOW_STEP_${input.status}`,
        entityType: "WorkflowRun",
        entityId: id,
        metadata: { stepKey: input.stepKey },
      },
    });
    await recordWorkflowEvent(tx, {
      eventType: `WORKFLOW_STEP_${input.status}`,
      idempotencyKey: `${id}:${input.stepKey}:${step.attempts}:${input.status}`,
      workflowRunId: id,
      payload: {
        userId: run.createdById,
        entityType: run.entityType,
        entityId: run.entityId,
        title: "Workflow step updated",
        notificationBody: `${run.workflow.name}: ${input.stepKey} is ${input.status.toLowerCase()}.`,
      },
    });
    return step;
  });
}

export async function completeRun(id: string, actor: Actor) {
  const run = await getAccessibleRun(id, actor);
  if (run.status !== WorkflowStatus.RUNNING || run.steps.length === 0 ||
      run.steps.some((step) =>
        step.status !== WorkflowStepStatus.COMPLETED && step.status !== WorkflowStepStatus.SKIPPED)) {
    throw new HttpError(409, "All workflow steps must be completed before the run can finish");
  }
  return prisma.$transaction(async (tx) => {
    const updated = await tx.workflowRun.update({
      where: { id },
      data: { status: WorkflowStatus.COMPLETED, completedAt: new Date() },
    });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "WORKFLOW_RUN_COMPLETED", entityType: "WorkflowRun", entityId: id },
    });
    await recordWorkflowEvent(tx, {
      eventType: "WORKFLOW_RUN_COMPLETED",
      idempotencyKey: `${id}:completed`,
      workflowRunId: id,
      payload: {
        userId: run.createdById,
        entityType: run.entityType,
        entityId: run.entityId,
        title: "Workflow completed",
        notificationBody: `${run.workflow.name} has completed.`,
      },
    });
    return updated;
  });
}

export async function resumeRun(id: string, actor: Actor) {
  const run = await getAccessibleRun(id, actor);
  if (run.status !== WorkflowStatus.PAUSED && run.status !== WorkflowStatus.FAILED) {
    throw new HttpError(409, "Only paused or failed workflows can be resumed");
  }
  return prisma.$transaction(async (tx) => {
    await tx.workflowStep.updateMany({
      where: { workflowRunId: id, status: WorkflowStepStatus.FAILED },
      data: { status: WorkflowStepStatus.PENDING, error: null, completedAt: null },
    });
    const updated = await tx.workflowRun.update({
      where: { id },
      data: { status: WorkflowStatus.RUNNING, completedAt: null },
    });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "WORKFLOW_RUN_RESUMED", entityType: "WorkflowRun", entityId: id },
    });
    await recordWorkflowEvent(tx, {
      eventType: "WORKFLOW_RUN_RESUMED",
      idempotencyKey: `${id}:resumed:${Date.now()}`,
      workflowRunId: id,
      payload: {
        userId: run.createdById,
        entityType: run.entityType,
        entityId: run.entityId,
        title: "Workflow resumed",
        notificationBody: `${run.workflow.name} has resumed.`,
      },
    });
    return updated;
  });
}

export async function pauseRun(id: string, actor: Actor) {
  const run = await getAccessibleRun(id, actor);
  if (run.status !== WorkflowStatus.RUNNING) throw new HttpError(409, "Only running workflows can be paused");
  return prisma.$transaction(async (tx) => {
    const updated = await tx.workflowRun.update({
      where: { id },
      data: { status: WorkflowStatus.PAUSED },
    });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "WORKFLOW_RUN_PAUSED", entityType: "WorkflowRun", entityId: id },
    });
    await recordWorkflowEvent(tx, {
      eventType: "WORKFLOW_RUN_PAUSED",
      idempotencyKey: `${id}:paused:${Date.now()}`,
      workflowRunId: id,
      payload: {
        userId: run.createdById,
        entityType: run.entityType,
        entityId: run.entityId,
        title: "Workflow paused",
        notificationBody: `${run.workflow.name} was paused.`,
      },
    });
    return updated;
  });
}

export async function cancelRun(id: string, actor: Actor) {
  const run = await getAccessibleRun(id, actor);
  if (run.status === WorkflowStatus.COMPLETED || run.status === WorkflowStatus.CANCELLED) {
    throw new HttpError(409, "Workflow run cannot be cancelled in its current state");
  }
  return prisma.$transaction(async (tx) => {
    const updated = await tx.workflowRun.update({
      where: { id },
      data: { status: WorkflowStatus.CANCELLED, completedAt: new Date() },
    });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "WORKFLOW_RUN_CANCELLED", entityType: "WorkflowRun", entityId: id },
    });
    await recordWorkflowEvent(tx, {
      eventType: "WORKFLOW_RUN_CANCELLED",
      idempotencyKey: `${id}:cancelled`,
      workflowRunId: id,
      payload: {
        userId: run.createdById,
        entityType: run.entityType,
        entityId: run.entityId,
        title: "Workflow cancelled",
        notificationBody: `${run.workflow.name} was cancelled.`,
      },
    });
    return updated;
  });
}

export async function requestApproval(
  id: string,
  input: { title: string; description: string },
  actor: Actor,
) {
  const run = await getAccessibleRun(id, actor);
  if (run.status !== WorkflowStatus.RUNNING) throw new HttpError(409, "Workflow run is not active");
  return prisma.$transaction(async (tx) => {
    const approval = await tx.approvalRequest.create({
      data: {
        requestType: "GENERAL",
        title: input.title,
        description: input.description,
        requestedBy: actor.id,
        requiredRole: "ADMIN",
        relatedEntityType: "WorkflowRun",
        relatedEntityId: id,
      },
    });
    await tx.approvalAction.create({
      data: { approvalId: approval.id, actorId: actor.id, decision: "PENDING", comment: input.description },
    });
    await tx.workflowRun.update({ where: { id }, data: { status: WorkflowStatus.WAITING_APPROVAL } });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "WORKFLOW_APPROVAL_REQUESTED", entityType: "WorkflowRun", entityId: id },
    });
    await recordWorkflowEvent(tx, {
      eventType: "WORKFLOW_APPROVAL_REQUESTED",
      idempotencyKey: `${id}:approval:${approval.id}`,
      workflowRunId: id,
      payload: {
        userId: run.createdById,
        entityType: run.entityType,
        entityId: run.entityId,
        title: "Workflow approval requested",
        notificationBody: input.title,
      },
    });
    return approval;
  });
}

export async function getRun(id: string, actor: Actor) {
  return getAccessibleRun(id, actor);
}
