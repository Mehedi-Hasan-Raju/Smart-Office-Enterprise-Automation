import { Prisma, WorkflowStatus, WorkflowStepStatus } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";
import { recordWorkflowEvent } from "../../shared/workflow-events";
import * as approvalService from "../approvals/approval.service";
import * as taskService from "../tasks/task.service";

type Actor = { id: string; roles: string[] };
type AiWorkflow = Prisma.WorkflowRunGetPayload<{
  include: { workflow: true; steps: true; agentRuns: true };
}>;

const elevatedRoles = ["CEO", "ADMIN"];
const canViewAllRuns = (actor: Actor) => actor.roles.some((role) => elevatedRoles.includes(role));

function assertTransition(current: WorkflowStatus, next: WorkflowStatus) {
  const transitions: Record<WorkflowStatus, WorkflowStatus[]> = {
    DRAFT: [WorkflowStatus.PENDING, WorkflowStatus.RUNNING, WorkflowStatus.FAILED, WorkflowStatus.CANCELLED],
    PENDING: [WorkflowStatus.RUNNING, WorkflowStatus.FAILED, WorkflowStatus.CANCELLED],
    RUNNING: [WorkflowStatus.WAITING_APPROVAL, WorkflowStatus.PAUSED, WorkflowStatus.COMPLETED, WorkflowStatus.FAILED, WorkflowStatus.CANCELLED],
    PAUSED: [WorkflowStatus.RUNNING, WorkflowStatus.CANCELLED],
    WAITING_APPROVAL: [WorkflowStatus.RUNNING, WorkflowStatus.FAILED, WorkflowStatus.CANCELLED],
    FAILED: [WorkflowStatus.RUNNING, WorkflowStatus.CANCELLED],
    COMPLETED: [],
    CANCELLED: [],
  };
  if (current !== next && !transitions[current].includes(next)) {
    throw new HttpError(409, `Workflow cannot transition from ${current} to ${next}`);
  }
}

async function findAccessibleRun(id: string, actor: Actor) {
  const run = await prisma.workflowRun.findUnique({
    where: { id },
    include: {
      workflow: true,
      steps: { orderBy: { stepKey: "asc" } },
      agentRuns: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!run || (run.createdById !== actor.id && !canViewAllRuns(actor))) {
    throw new HttpError(404, "AI workflow not found");
  }
  return run;
}

export async function createRun(
  input: { workflowName: string; idempotencyKey: string; inputData: Record<string, Prisma.JsonValue> },
  actor: Actor,
) {
  const existing = await prisma.workflowRun.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: { workflow: true, steps: true, agentRuns: true },
  });
  if (existing) {
    if (existing.createdById !== actor.id || existing.workflow.name !== input.workflowName) {
      throw new HttpError(409, "Idempotency key was already used for a different workflow");
    }
    return existing;
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const workflow = await tx.workflow.upsert({
        where: { name_version: { name: input.workflowName, version: 1 } },
        create: { name: input.workflowName, version: 1 },
        update: { isActive: true },
      });
      const run = await tx.workflowRun.create({
        data: {
          workflowId: workflow.id,
          entityType: "AI_WORKFLOW",
          entityId: input.idempotencyKey,
          status: WorkflowStatus.PENDING,
          state: input.inputData as Prisma.InputJsonValue,
          inputData: input.inputData as Prisma.InputJsonValue,
          idempotencyKey: input.idempotencyKey,
          createdById: actor.id,
        },
        include: { workflow: true, steps: true, agentRuns: true },
      });
      await tx.auditLog.create({
        data: { actorId: actor.id, action: "AI_WORKFLOW_CREATED", entityType: "WorkflowRun", entityId: run.id },
      });
      await recordWorkflowEvent(tx, {
        eventType: "workflow:created",
        idempotencyKey: `${input.idempotencyKey}:created`,
        workflowRunId: run.id,
        payload: { userId: actor.id, workflowRunId: run.id, status: run.status },
      });
      return run;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const raced = await prisma.workflowRun.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
        include: { workflow: true, steps: true, agentRuns: true },
      });
      if (raced && raced.createdById === actor.id && raced.workflow.name === input.workflowName) return raced;
      if (raced) throw new HttpError(409, "Idempotency key was already used for a different workflow");
    }
    throw error;
  }
}

export async function listRuns(actor: Actor) {
  return prisma.workflowRun.findMany({
    where: {
      entityType: "AI_WORKFLOW",
      ...(canViewAllRuns(actor) ? {} : { createdById: actor.id }),
    },
    include: {
      workflow: true,
      steps: { orderBy: { stepKey: "asc" } },
      agentRuns: { orderBy: { createdAt: "asc" } },
    },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
}

export async function getRun(id: string, actor: Actor) {
  const run = await findAccessibleRun(id, actor);
  if (run.entityType !== "AI_WORKFLOW") throw new HttpError(404, "AI workflow not found");
  const approvals = await prisma.approvalRequest.findMany({
    where: { relatedEntityType: "WorkflowRun", relatedEntityId: id },
    include: { actions: { orderBy: { createdAt: "asc" } } },
    orderBy: { createdAt: "desc" },
  });
  return { ...run, approvals };
}

export async function updateRun(
  id: string,
  input: {
    status?: WorkflowStatus;
    state?: Record<string, Prisma.JsonValue>;
    outputData?: Prisma.JsonValue;
    currentStep?: string | null;
    errorMessage?: string | null;
    eventType?: string;
    eventKey?: string;
  },
  actor: Actor,
) {
  const run = await findAccessibleRun(id, actor);
  if (run.entityType !== "AI_WORKFLOW") throw new HttpError(404, "AI workflow not found");
  if (input.status) assertTransition(run.status, input.status);
  if (input.eventType && !input.eventKey) throw new HttpError(400, "An event idempotency key is required");

  return prisma.$transaction(async (tx) => {
    const changed = await tx.workflowRun.updateMany({
      where: { id, status: run.status },
      data: {
        ...(input.status ? { status: input.status } : {}),
        ...(input.state ? { state: input.state as Prisma.InputJsonValue } : {}),
        ...(input.outputData !== undefined ? { outputData: input.outputData as Prisma.InputJsonValue } : {}),
        ...(input.currentStep !== undefined ? { currentStep: input.currentStep } : {}),
        ...(input.errorMessage !== undefined ? { errorMessage: input.errorMessage } : {}),
        ...(input.status === WorkflowStatus.COMPLETED || input.status === WorkflowStatus.CANCELLED
          ? { completedAt: new Date() }
          : input.status ? { completedAt: null } : {}),
      },
    });
    if (changed.count !== 1) throw new HttpError(409, "Workflow status changed while this update was being applied");
    const updated = await tx.workflowRun.findUniqueOrThrow({ where: { id } });
    if (input.eventType && input.eventKey) {
      await recordWorkflowEvent(tx, {
        eventType: input.eventType,
        idempotencyKey: input.eventKey,
        workflowRunId: id,
        payload: { userId: run.createdById, workflowRunId: id, status: updated.status, currentStep: updated.currentStep },
      });
    }
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: input.status ? `AI_WORKFLOW_${input.status}` : "AI_WORKFLOW_STATE_UPDATED",
        entityType: "WorkflowRun",
        entityId: id,
        metadata: input.currentStep ? { currentStep: input.currentStep } : undefined,
      },
    });
    return updated;
  });
}

export async function updateStep(
  id: string,
  input: {
    stepKey: string;
    status: WorkflowStepStatus;
    input?: Record<string, Prisma.JsonValue>;
    output?: Record<string, Prisma.JsonValue>;
    error?: string;
    eventKey: string;
  },
  actor: Actor,
) {
  const run = await findAccessibleRun(id, actor);
  if (run.entityType !== "AI_WORKFLOW") throw new HttpError(404, "AI workflow not found");
  if (run.status !== WorkflowStatus.RUNNING && run.status !== WorkflowStatus.PENDING) {
    throw new HttpError(409, "AI workflow is not executing");
  }
  const prior = await prisma.workflowStep.findUnique({
    where: { workflowRunId_stepKey: { workflowRunId: id, stepKey: input.stepKey } },
  });
  if (prior?.status === WorkflowStepStatus.COMPLETED || prior?.status === WorkflowStepStatus.SKIPPED) {
    if (prior.status === input.status) return prior;
    throw new HttpError(409, "A completed workflow step cannot be changed");
  }

  return prisma.$transaction(async (tx) => {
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
    const status = input.status === WorkflowStepStatus.FAILED
      ? WorkflowStatus.FAILED
      : input.status === WorkflowStepStatus.WAITING_APPROVAL
        ? WorkflowStatus.WAITING_APPROVAL
        : WorkflowStatus.RUNNING;
    const changed = await tx.workflowRun.updateMany({
      where: { id, status: run.status },
      data: { status, currentStep: input.stepKey, errorMessage: input.error ?? null },
    });
    if (changed.count !== 1) throw new HttpError(409, "Workflow status changed while this step was being applied");
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `AI_WORKFLOW_STEP_${input.status}`,
        entityType: "WorkflowRun",
        entityId: id,
        metadata: { stepKey: input.stepKey, attempts: step.attempts },
      },
    });
    await recordWorkflowEvent(tx, {
      eventType: `workflow:step:${input.status.toLowerCase()}`,
      idempotencyKey: input.eventKey,
      workflowRunId: id,
      payload: { userId: run.createdById, workflowRunId: id, stepKey: input.stepKey, status: input.status },
    });
    return step;
  });
}

export async function createAgentRun(
  workflowRunId: string,
  input: {
    agentName: string;
    input: Prisma.JsonValue;
    status: string;
    output?: Prisma.JsonValue;
    executionMetadata?: Record<string, Prisma.JsonValue>;
    errorMessage?: string;
  },
  actor: Actor,
) {
  const workflowRun = await findAccessibleRun(workflowRunId, actor);
  if (workflowRun.entityType !== "AI_WORKFLOW") throw new HttpError(404, "AI workflow not found");
  const agent = await prisma.agent.findUnique({ where: { name: input.agentName }, select: { id: true } });
  const agentRun = await prisma.agentRun.create({
    data: {
      workflowRunId,
      agentId: agent?.id,
      requestedById: actor.id,
      agentName: input.agentName,
      status: input.status,
      input: input.input as Prisma.InputJsonValue,
      output: input.output as Prisma.InputJsonValue | undefined,
      executionMetadata: input.executionMetadata as Prisma.InputJsonValue | undefined,
      errorMessage: input.errorMessage,
      startedAt: input.status === "RUNNING" ? new Date() : undefined,
      completedAt: input.status === "COMPLETED" || input.status === "FAILED" || input.status === "SKIPPED"
        ? new Date()
        : undefined,
    },
  });
  await recordAgentEvent(workflowRunId, agentRun.id, input.agentName, input.status.toLowerCase(), actor);
  return agentRun;
}

export async function updateAgentRun(
  id: string,
  input: {
    status: string;
    output?: Prisma.JsonValue;
    executionMetadata?: Record<string, Prisma.JsonValue>;
    errorMessage?: string;
  },
  actor: Actor,
) {
  const agentRun = await prisma.agentRun.findUnique({ where: { id }, select: { workflowRunId: true, agentName: true } });
  if (!agentRun?.workflowRunId) throw new HttpError(404, "Agent run not found");
  const workflowRun = await findAccessibleRun(agentRun.workflowRunId, actor);
  if (workflowRun.entityType !== "AI_WORKFLOW") throw new HttpError(404, "Agent run not found");
  const updated = await prisma.agentRun.update({
    where: { id },
    data: {
      status: input.status,
      output: input.output as Prisma.InputJsonValue | undefined,
      executionMetadata: input.executionMetadata as Prisma.InputJsonValue | undefined,
      errorMessage: input.errorMessage,
      completedAt: new Date(),
    },
  });
  await recordAgentEvent(agentRun.workflowRunId, id, agentRun.agentName, input.status.toLowerCase(), actor);
  return updated;
}

async function recordAgentEvent(workflowRunId: string, agentRunId: string, agentName: string, status: string, actor: Actor) {
  await prisma.$transaction(async (tx) => {
    await recordWorkflowEvent(tx, {
      eventType: `agent:${status}`,
      idempotencyKey: `${agentRunId}:${status}`,
      workflowRunId,
      payload: { userId: actor.id, workflowRunId, agentRunId, agentName, status },
    });
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `AI_AGENT_${status.toUpperCase()}`,
        entityType: "AgentRun",
        entityId: agentRunId,
        metadata: { workflowRunId, agentName },
      },
    });
  });
}

export async function createApproval(
  workflowRunId: string,
  input: {
    title: string;
    description: string;
    requestType: "PROJECT" | "PROJECT_PLAN" | "BUDGET" | "RESOURCE_ALLOCATION" | "LEAVE" | "RECRUITMENT" | "TASK_REVIEW" | "RELEASE" | "PERMISSION_CHANGE" | "GENERAL";
    requestData?: Record<string, Prisma.JsonValue>;
  },
  actor: Actor,
) {
  const run = await findAccessibleRun(workflowRunId, actor);
  if (run.entityType !== "AI_WORKFLOW" || run.status !== WorkflowStatus.RUNNING) {
    throw new HttpError(409, "AI workflow cannot request approval in its current state");
  }
  const approval = await approvalService.createApproval({
    ...input,
    relatedEntityType: "WorkflowRun",
    relatedEntityId: workflowRunId,
  }, actor);
  await updateRun(workflowRunId, {
    status: WorkflowStatus.WAITING_APPROVAL,
    currentStep: run.currentStep,
    eventType: "workflow:waiting_approval",
    eventKey: `${workflowRunId}:approval:${approval.id}:waiting`,
  }, actor);
  return approval;
}

export async function applyApprovedAssignments(workflowRunId: string, approvalId: string, actor: Actor) {
  const run = await findAccessibleRun(workflowRunId, actor);
  if (run.entityType !== "AI_WORKFLOW" || run.status !== WorkflowStatus.RUNNING) {
    throw new HttpError(409, "AI workflow cannot apply assignments in its current state");
  }
  return taskService.assignApprovedWorkflowBatch(workflowRunId, approvalId, actor);
}

export async function cancelRun(id: string, actor: Actor) {
  const run = await findAccessibleRun(id, actor);
  if (run.status === WorkflowStatus.COMPLETED || run.status === WorkflowStatus.CANCELLED) {
    throw new HttpError(409, "Workflow cannot be cancelled in its current state");
  }

  return prisma.$transaction(async (tx) => {
    const changed = await tx.workflowRun.updateMany({
      where: { id, status: run.status },
      data: { status: WorkflowStatus.CANCELLED, completedAt: new Date(), errorMessage: null },
    });
    if (changed.count !== 1) throw new HttpError(409, "Workflow status changed while cancellation was being applied");

    const pendingApprovals = await tx.approvalRequest.findMany({
      where: { relatedEntityType: "WorkflowRun", relatedEntityId: id, status: "PENDING" },
      select: { id: true, requestedBy: true, title: true },
    });
    for (const approval of pendingApprovals) {
      const approvalChanged = await tx.approvalRequest.updateMany({
        where: { id: approval.id, status: "PENDING" },
        data: { status: "CANCELLED", reviewedBy: actor.id, reviewedAt: new Date() },
      });
      if (approvalChanged.count !== 1) {
        throw new HttpError(409, "Approval status changed while workflow cancellation was being applied");
      }
      await tx.approvalAction.create({
        data: {
          approvalId: approval.id,
          actorId: actor.id,
          decision: "CANCELLED",
          comment: "The linked workflow was cancelled.",
        },
      });
      await recordWorkflowEvent(tx, {
        eventType: "WORKFLOW_APPROVAL_CANCELLED",
        idempotencyKey: `${approval.id}:workflow-cancelled`,
        workflowRunId: id,
        payload: {
          userId: approval.requestedBy,
          entityType: "ApprovalRequest",
          entityId: approval.id,
          title: "Workflow approval cancelled",
          notificationBody: approval.title,
        },
      });
    }

    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "AI_WORKFLOW_CANCELLED",
        entityType: "WorkflowRun",
        entityId: id,
      },
    });
    await recordWorkflowEvent(tx, {
      eventType: "workflow:cancelled",
      idempotencyKey: `${id}:cancelled`,
      workflowRunId: id,
      payload: { userId: run.createdById, workflowRunId: id, status: WorkflowStatus.CANCELLED },
    });
    return tx.workflowRun.findUniqueOrThrow({
      where: { id },
      include: { workflow: true, steps: true, agentRuns: true },
    });
  });
}
