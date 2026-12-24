import { z } from "zod";

export const attendanceSchema = z.object({
  workDate: z.coerce.date(),
  action: z.enum(["CHECK_IN", "CHECK_OUT"]).optional(),
  employeeId: z.string().min(1).max(100).optional(),
  status: z.enum(["PRESENT", "ABSENT", "LATE", "HALF_DAY"]).optional(),
  checkIn: z.coerce.date().nullable().optional(),
  checkOut: z.coerce.date().nullable().optional(),
  note: z.string().max(2000).nullable().optional(),
}).strict();

export const leaveRequestSchema = z.object({
  employeeId: z.string().min(1).max(100).optional(),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  reason: z.string().trim().min(5).max(3000),
}).strict().refine((value) => value.endDate >= value.startDate, {
  path: ["endDate"],
  message: "Leave end date must be on or after the start date",
});

export const leaveDecisionSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
  reviewNote: z.string().trim().min(2).max(2000).optional(),
}).strict().refine((value) => value.status !== "REJECTED" || Boolean(value.reviewNote), {
  path: ["reviewNote"],
  message: "A rejection note is required",
});

export const recruitmentCreateSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().max(5000).optional(),
  openings: z.number().int().min(1).max(500).default(1),
  departmentId: z.string().min(1).max(100).nullable().optional(),
}).strict();

export const recruitmentUpdateSchema = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  description: z.string().max(5000).nullable().optional(),
  openings: z.number().int().min(1).max(500).optional(),
  departmentId: z.string().min(1).max(100).nullable().optional(),
  status: z.enum(["OPEN", "ON_HOLD", "CLOSED"]).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "At least one field must be provided",
});

export const employeeSkillsSchema = z.object({
  skills: z.array(z.string().trim().min(1).max(80)).max(100),
}).strict();
