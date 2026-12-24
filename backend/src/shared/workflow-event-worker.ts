import type { Prisma } from "@prisma/client";
import { WorkflowEventStatus } from "@prisma/client";
import type { Server } from "socket.io";
import { prisma } from "../config/database";

let nextFailedRetryAt = 0;

function asPayload(value: Prisma.JsonValue): Prisma.JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}

async function processEvent(eventId: string, io: Server): Promise<boolean> {
  const event = await prisma.workflowEvent.findUnique({ where: { id: eventId } });
  if (!event) throw new Error(`Workflow event ${eventId} was not found`);
  if (event.status === WorkflowEventStatus.PROCESSED) return false;

  const claimed = await prisma.workflowEvent.updateMany({
    where: {
      id: event.id,
      status: { in: [WorkflowEventStatus.PENDING, WorkflowEventStatus.FAILED] },
    },
    data: { status: WorkflowEventStatus.PROCESSING },
  });
  if (claimed.count !== 1) return false;

  try {
    const payload = asPayload(event.payload);
    if (typeof payload.userId === "string" &&
        typeof payload.title === "string" &&
        typeof payload.notificationBody === "string") {
      const preference = await prisma.notificationPreference.findUnique({
        where: { userId_eventType: { userId: payload.userId, eventType: event.eventType } },
        select: { enabled: true },
      });
      if (preference?.enabled !== false) {
        await prisma.notification.upsert({
          where: { sourceEventId: event.id },
          create: {
            userId: payload.userId,
            sourceEventId: event.id,
            title: payload.title,
            body: payload.notificationBody,
            data: payload,
          },
          update: {},
        });
      }
    }

    const roomNames: string[] = [];
    if (typeof payload.userId === "string") roomNames.push(`user:${payload.userId}`);
    if (typeof payload.projectId === "string") roomNames.push(`project:${payload.projectId}`);
    if (Array.isArray(payload.roleAudience)) {
      for (const role of payload.roleAudience) {
        if (typeof role === "string") roomNames.push(`role:${role}`);
      }
    }
    if (roomNames.length > 0) {
      io.to(roomNames).emit("business:event", {
        id: event.id,
        type: event.eventType,
        entityType: typeof payload.entityType === "string" ? payload.entityType : undefined,
        entityId: typeof payload.entityId === "string" ? payload.entityId : undefined,
        projectId: typeof payload.projectId === "string" ? payload.projectId : undefined,
        title: typeof payload.title === "string" ? payload.title : undefined,
        occurredAt: event.occurredAt,
      });
    }

    await prisma.workflowEvent.update({
      where: { id: event.id },
      data: { status: WorkflowEventStatus.PROCESSED, processedAt: new Date() },
    });
    return true;
  } catch (error) {
    await prisma.workflowEvent.update({
      where: { id: event.id },
      data: { status: WorkflowEventStatus.FAILED },
    });
    throw error;
  }
}

export async function processPendingWorkflowEvents(io: Server) {
  const retryFailed = Date.now() >= nextFailedRetryAt;
  const events = await prisma.workflowEvent.findMany({
    where: retryFailed
      ? { status: { in: [WorkflowEventStatus.PENDING, WorkflowEventStatus.FAILED] } }
      : { status: WorkflowEventStatus.PENDING },
    orderBy: { occurredAt: "asc" },
    take: 100,
    select: { id: true },
  });
  let processed = 0;
  let failed = false;
  for (const event of events) {
    try {
      if (await processEvent(event.id, io)) processed += 1;
    } catch (error) {
      failed = true;
      console.error(`Workflow event ${event.id} processing failed and will be retried:`, error);
    }
  }
  if (failed) nextFailedRetryAt = Date.now() + 30_000;
  else if (retryFailed) nextFailedRetryAt = 0;
  return processed;
}
