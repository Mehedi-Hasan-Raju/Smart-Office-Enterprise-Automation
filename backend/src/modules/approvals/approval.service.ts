import type { ApprovalType } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";
import { recordWorkflowEvent } from "../../shared/workflow-events";
import type { ApprovalDecision, CreateApprovalInput } from "./approval.types";

type Actor = { id: string; roles: string[] };

const requiredRoles: Record<ApprovalType, string> = {
  PROJECT: "CEO",
  PROJECT_PLAN: "PROJECT_MANAGER",
  BUDGET: "FINANCE_MANAGER",
  RESOURCE_ALLOCATION: "HR_MANAGER",
  LEAVE: "HR_MANAGER",
  RECRUITMENT: "HR_MANAGER",
  TASK_REVIEW: "TEAM_LEAD",
  RELEASE: "CEO",
  PERMISSION_CHANGE: "ADMIN",
  GENERAL: "ADMIN",
};

export function listApprovals(actor: Actor) {
  const isAdministrator = actor.roles.some((role) => ["CEO", "ADMIN"].includes(role));
  return prisma.approvalRequest.findMany({
    where: isAdministrator
      ? undefined
      : { OR: [{ requestedBy: actor.id }, { requiredRole: { in: actor.roles } }] },
    include: {
      actions: { orderBy: { createdAt: "asc" } },
      requester: { select: { id: true, name: true, email: true } },
      reviewer: { select: { id: true, name: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function createApproval(input: CreateApprovalInput, actor: Actor) {
  const approval = await prisma.$transaction(async (tx) => {
    const row = await tx.approvalRequest.create({
      data: { ...input, requestedBy: actor.id, requiredRole: requiredRoles[input.requestType] },
    });
    await tx.approvalAction.create({
      data: {
        approvalId: row.id,
        actorId: actor.id,
        decision: "PENDING",
        comment: input.description,
      },
    });
    const audit = await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "APPROVAL_REQUESTED",
        entityType: "ApprovalRequest",
        entityId: row.id,
        metadata: { requestType: input.requestType, requiredRole: row.requiredRole },
      },
    });
    await recordWorkflowEvent(tx, {
      eventType: "APPROVAL_REQUESTED",
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        userId: actor.id,
        roleAudience: [row.requiredRole],
        entityType: "ApprovalRequest",
        entityId: row.id,
        title: "Approval requested",
        notificationBody: row.title,
      },
    });
    return tx.approvalRequest.findUniqueOrThrow({
      where: { id: row.id },
      include: { actions: { orderBy: { createdAt: "asc" } } },
    });
  });
  return approval;
}

export async function decideApproval(id: string, decision: ApprovalDecision, actor: Actor) {
  return prisma.$transaction(async (tx) => {
    const approval = await tx.approvalRequest.findUnique({ where: { id } });
    if (!approval) throw new HttpError(404, "Approval request not found");
    if (approval.status !== "PENDING") throw new HttpError(409, "Approval request has already been decided");
    if (approval.requestedBy === actor.id) throw new HttpError(403, "You cannot approve your own request");
    if (!actor.roles.includes(approval.requiredRole)) {
      throw new HttpError(403, `This request requires the ${approval.requiredRole} role`);
    }

    const updated = await tx.approvalRequest.updateMany({
      where: { id, status: "PENDING" },
      data: { status: decision.status, reviewedBy: actor.id, reviewedAt: new Date() },
    });
    if (updated.count !== 1) throw new HttpError(409, "Approval request was decided concurrently");

    await tx.approvalAction.create({
      data: {
        approvalId: id,
        actorId: actor.id,
        decision: decision.status,
        comment: decision.comment,
      },
    });
    if (approval.relatedEntityType === "WorkflowRun" && approval.relatedEntityId) {
      const run = await tx.workflowRun.findUnique({ where: { id: approval.relatedEntityId } });
      if (!run || run.status !== "WAITING_APPROVAL") {
        throw new HttpError(409, "Workflow is no longer waiting for approval");
      }
      await tx.workflowRun.update({
        where: { id: run.id },
        data: {
          status: decision.status === "APPROVED" ? "RUNNING" : "FAILED",
          completedAt: decision.status === "REJECTED" ? new Date() : null,
        },
      });
      await recordWorkflowEvent(tx, {
        eventType: `WORKFLOW_APPROVAL_${decision.status}`,
        idempotencyKey: `${approval.id}:decision`,
        workflowRunId: run.id,
        payload: {
          userId: run.createdById,
          entityType: run.entityType,
          entityId: run.entityId,
          title: `Workflow approval ${decision.status.toLowerCase()}`,
          notificationBody: decision.comment ?? approval.title,
        },
      });
    }
    const audit = await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `APPROVAL_${decision.status}`,
        entityType: "ApprovalRequest",
        entityId: id,
        metadata: { requestType: approval.requestType, comment: decision.comment },
      },
    });
    await recordWorkflowEvent(tx, {
      eventType: `APPROVAL_${decision.status}`,
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        userId: approval.requestedBy,
        entityType: "ApprovalRequest",
        entityId: id,
        title: `Approval ${decision.status.toLowerCase()}`,
        notificationBody: decision.comment ?? approval.title,
      },
    });
    return tx.approvalRequest.findUniqueOrThrow({
      where: { id },
      include: { actions: { orderBy: { createdAt: "asc" } } },
    });
  });
}
