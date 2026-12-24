import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";

export async function listNotifications(userId: string, take: number) {
  if (!Number.isInteger(take) || take < 1 || take > 100) {
    throw new HttpError(400, "Notification limit must be between 1 and 100");
  }
  return prisma.notification.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    take,
  });
}

export async function markNotificationRead(id: string, userId: string) {
  const updated = await prisma.notification.updateMany({
    where: { id, userId, readAt: null },
    data: { readAt: new Date() },
  });
  if (updated.count === 0) {
    const notification = await prisma.notification.findFirst({ where: { id, userId }, select: { id: true } });
    if (!notification) throw new HttpError(404, "Notification not found");
  }
  return { id, read: true };
}

export function listPreferences(userId: string) {
  return prisma.notificationPreference.findMany({
    where: { userId },
    orderBy: { eventType: "asc" },
  });
}

export function updatePreference(userId: string, eventType: string, enabled: boolean) {
  return prisma.notificationPreference.upsert({
    where: { userId_eventType: { userId, eventType } },
    create: { userId, eventType, enabled },
    update: { enabled },
  });
}
