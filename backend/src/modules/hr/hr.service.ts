import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";
import { recordWorkflowEvent } from "../../shared/workflow-events";

type Actor = { id: string; roles: string[] };
const hrRoles = ["CEO", "ADMIN", "HR_MANAGER"];

function canManageHR(actor: Actor): boolean {
  return actor.roles.some((role) => hrRoles.includes(role));
}

async function employeeForUser(userId: string) {
  const employee = await prisma.employee.findUnique({ where: { userId }, select: { id: true } });
  if (!employee) throw new HttpError(404, "Employee profile not found");
  return employee;
}

export async function listAttendance(actor: Actor, employeeId?: string, startDate?: Date, endDate?: Date) {
  const where: Prisma.AttendanceWhereInput = {};
  if (canManageHR(actor)) {
    if (employeeId) where.employeeId = employeeId;
  } else {
    where.employeeId = (await employeeForUser(actor.id)).id;
  }
  if (startDate || endDate) {
    where.workDate = {
      ...(startDate ? { gte: startDate } : {}),
      ...(endDate ? { lte: endDate } : {}),
    };
  }
  return prisma.attendance.findMany({
    where,
    include: { employee: { select: { id: true, employeeCode: true, user: { select: { id: true, name: true } } } } },
    orderBy: { workDate: "desc" },
  });
}

function dateOnly(value: Date): Date {
  return new Date(Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()));
}

export async function recordAttendance(input: {
  workDate: Date;
  action?: "CHECK_IN" | "CHECK_OUT";
  employeeId?: string;
  status?: "PRESENT" | "ABSENT" | "LATE" | "HALF_DAY";
  checkIn?: Date | null;
  checkOut?: Date | null;
  note?: string | null;
}, actor: Actor) {
  const manages = canManageHR(actor);
  const employeeId = manages && input.employeeId
    ? input.employeeId
    : (await employeeForUser(actor.id)).id;
  const workDate = dateOnly(input.workDate);

  if (manages) {
    if (input.checkIn && input.checkOut && input.checkOut < input.checkIn) {
      throw new HttpError(400, "Check-out must be after check-in");
    }
    return prisma.attendance.upsert({
      where: { employeeId_workDate: { employeeId, workDate } },
      create: {
        employeeId,
        workDate,
        status: input.status ?? "PRESENT",
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        note: input.note,
      },
      update: {
        status: input.status,
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        note: input.note,
      },
    });
  }

  if (input.status || input.checkIn || input.checkOut || input.note !== undefined || !input.action) {
    throw new HttpError(400, "Employees must use CHECK_IN or CHECK_OUT without overriding attendance fields");
  }
  const current = await prisma.attendance.findUnique({
    where: { employeeId_workDate: { employeeId, workDate } },
  });
  if (input.action === "CHECK_IN") {
    if (current) throw new HttpError(409, "Attendance has already been checked in for this date");
    return prisma.attendance.create({
      data: { employeeId, workDate, checkIn: new Date(), status: "PRESENT" },
    });
  }
  if (!current?.checkIn || current.checkOut) {
    throw new HttpError(409, "A check-in is required before check-out");
  }
  return prisma.attendance.update({
    where: { id: current.id },
    data: { checkOut: new Date() },
  });
}

export async function listLeaveRequests(actor: Actor) {
  const where = canManageHR(actor)
    ? undefined
    : { employeeId: (await employeeForUser(actor.id)).id };
  return prisma.leaveRequest.findMany({
    where,
    include: {
      employee: { include: { user: { select: { id: true, name: true, email: true } } } },
      reviewer: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function createLeaveRequest(input: {
  employeeId?: string;
  startDate: Date;
  endDate: Date;
  reason: string;
}, actor: Actor) {
  const employeeId = canManageHR(actor) && input.employeeId
    ? input.employeeId
    : (await employeeForUser(actor.id)).id;
  const overlap = await prisma.leaveRequest.findFirst({
    where: {
      employeeId,
      status: { in: ["PENDING", "APPROVED"] },
      startDate: { lte: dateOnly(input.endDate) },
      endDate: { gte: dateOnly(input.startDate) },
    },
    select: { id: true },
  });
  if (overlap) throw new HttpError(409, "This leave request overlaps an existing pending or approved request");
  return prisma.$transaction(async (tx) => {
    const request = await tx.leaveRequest.create({
      data: {
        employeeId,
        startDate: dateOnly(input.startDate),
        endDate: dateOnly(input.endDate),
        reason: input.reason,
      },
      include: { employee: { select: { userId: true } } },
    });
    const audit = await tx.auditLog.create({
      data: { actorId: actor.id, action: "LEAVE_REQUESTED", entityType: "LeaveRequest", entityId: request.id },
    });
    await recordWorkflowEvent(tx, {
      eventType: "LEAVE_REQUESTED",
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        userId: request.employee.userId,
        roleAudience: ["HR_MANAGER"],
        entityType: "LeaveRequest",
        entityId: request.id,
        title: "Leave request submitted",
        notificationBody: `A leave request was submitted for ${request.startDate.toISOString().slice(0, 10)}.`,
      },
    });
    return request;
  });
}

export async function decideLeaveRequest(
  id: string,
  decision: { status: "APPROVED" | "REJECTED"; reviewNote?: string },
  actor: Actor,
) {
  if (!canManageHR(actor)) throw new HttpError(403, "HR permissions are required to decide leave requests");
  return prisma.$transaction(async (tx) => {
    const request = await tx.leaveRequest.findUnique({
      where: { id },
      include: { employee: { select: { userId: true } } },
    });
    if (!request) throw new HttpError(404, "Leave request not found");
    if (request.status !== "PENDING") throw new HttpError(409, "Leave request has already been decided");
    if (request.employee.userId === actor.id) throw new HttpError(403, "You cannot decide your own leave request");
    const update = await tx.leaveRequest.updateMany({
      where: { id, status: "PENDING" },
      data: {
        status: decision.status,
        reviewerId: actor.id,
        reviewedAt: new Date(),
        reviewNote: decision.reviewNote,
      },
    });
    if (update.count !== 1) throw new HttpError(409, "Leave request was decided concurrently");
    const audit = await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `LEAVE_${decision.status}`,
        entityType: "LeaveRequest",
        entityId: id,
      },
    });
    const updatedRequest = await tx.leaveRequest.findUniqueOrThrow({
      where: { id },
      include: { employee: { select: { userId: true } } },
    });
    await recordWorkflowEvent(tx, {
      eventType: `LEAVE_${decision.status}`,
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        userId: updatedRequest.employee.userId,
        entityType: "LeaveRequest",
        entityId: id,
        title: `Leave request ${decision.status.toLowerCase()}`,
        notificationBody: decision.reviewNote ?? `Your leave request was ${decision.status.toLowerCase()}.`,
      },
    });
    return updatedRequest;
  });
}

export function listRecruitments() {
  return prisma.recruitment.findMany({
    include: { department: true, createdBy: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" },
  });
}

export async function createRecruitment(input: {
  title: string;
  description?: string;
  openings: number;
  departmentId?: string | null;
}, actor: Actor) {
  if (!canManageHR(actor)) throw new HttpError(403, "HR permissions are required to create recruitment records");
  return prisma.recruitment.create({
    data: { ...input, createdById: actor.id },
    include: { department: true },
  });
}

export async function updateRecruitment(id: string, data: Prisma.RecruitmentUncheckedUpdateInput, actor: Actor) {
  if (!canManageHR(actor)) throw new HttpError(403, "HR permissions are required to update recruitment records");
  return prisma.recruitment.update({ where: { id }, data, include: { department: true } });
}

export async function listSkills(actor: Actor) {
  if (canManageHR(actor)) {
    return prisma.skill.findMany({
      include: { _count: { select: { employees: true } } },
      orderBy: { name: "asc" },
    });
  }
  const employee = await employeeForUser(actor.id);
  return prisma.skill.findMany({
    where: { employees: { some: { employeeId: employee.id } } },
    orderBy: { name: "asc" },
  });
}

export async function replaceEmployeeSkills(employeeId: string, names: string[], actor: Actor) {
  if (!canManageHR(actor)) throw new HttpError(403, "HR permissions are required to update employee skills");
  const employee = await prisma.employee.findUnique({ where: { id: employeeId }, select: { id: true } });
  if (!employee) throw new HttpError(404, "Employee not found");
  const uniqueNames = [...new Set(names.map((name) => name.trim()))];
  return prisma.$transaction(async (tx) => {
    const skills = await Promise.all(uniqueNames.map((name) =>
      tx.skill.upsert({ where: { name }, update: {}, create: { name } }),
    ));
    await tx.employeeSkill.deleteMany({ where: { employeeId } });
    if (skills.length > 0) {
      await tx.employeeSkill.createMany({
        data: skills.map((skill) => ({ employeeId, skillId: skill.id })),
        skipDuplicates: true,
      });
    }
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "EMPLOYEE_SKILLS_UPDATED", entityType: "Employee", entityId: employeeId },
    });
    return tx.employeeSkill.findMany({ where: { employeeId }, include: { skill: true } });
  });
}
