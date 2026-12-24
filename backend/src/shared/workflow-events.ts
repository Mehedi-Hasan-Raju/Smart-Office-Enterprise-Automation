import { Prisma } from "@prisma/client";
import { prisma } from "../config/database";

type WorkflowEventStore = Pick<Prisma.TransactionClient, "workflowEvent">;

export async function recordWorkflowEvent(
  db: WorkflowEventStore,
  input: {
    eventType: string;
    idempotencyKey: string;
    payload: Prisma.InputJsonValue;
    workflowRunId?: string;
  },
) {
  const existing = await db.workflowEvent.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
  });
  if (existing) return existing;
  return db.workflowEvent.create({
    data: {
      eventType: input.eventType,
      idempotencyKey: input.idempotencyKey,
      payload: input.payload,
      workflowRunId: input.workflowRunId,
    },
  });
}

export async function recoverInterruptedWorkflowEvents() {
  return prisma.workflowEvent.updateMany({
    where: { status: "PROCESSING" },
    data: { status: "PENDING" },
  });
}
