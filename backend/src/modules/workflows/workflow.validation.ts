import { z } from "zod";

export const workflowCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  version: z.number().int().min(1).default(1),
}).strict();

export const workflowRunSchema = z.object({
  entityType: z.enum(["Project", "Task", "LeaveRequest", "Expense", "Invoice"]),
  entityId: z.string().min(1).max(100),
  state: z.record(z.string(), z.json()).default({}),
}).strict();

export const workflowStepSchema = z.object({
  stepKey: z.string().trim().min(1).max(120),
  status: z.enum(["RUNNING", "WAITING_APPROVAL", "COMPLETED", "FAILED", "SKIPPED"]),
  input: z.record(z.string(), z.json()).optional(),
  output: z.record(z.string(), z.json()).optional(),
  error: z.string().trim().max(2000).optional(),
}).strict().refine((value) => value.status !== "FAILED" || Boolean(value.error), {
  path: ["error"],
  message: "An error description is required for a failed step",
});

export const workflowApprovalSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().trim().min(2).max(3000),
}).strict();
