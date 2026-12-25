import { z } from "zod";

const jsonObjectSchema = z.record(z.string(), z.json());
const workflowStatuses = ["DRAFT", "PENDING", "RUNNING", "PAUSED", "WAITING_APPROVAL", "COMPLETED", "FAILED", "CANCELLED"] as const;
const stepStatuses = ["PENDING", "RUNNING", "WAITING_APPROVAL", "COMPLETED", "FAILED", "SKIPPED"] as const;

export const commandSchema = z.object({
  message: z.string().trim().min(2).max(4000),
  agentName: z.string().trim().min(2).max(120).optional(),
}).strict();

export const workflowCreateSchema = z.object({
  workflowName: z.string().trim().min(2).max(120),
  idempotencyKey: z.string().trim().min(1).max(200),
  inputData: jsonObjectSchema,
}).strict();

export const workflowUpdateSchema = z.object({
  status: z.enum(workflowStatuses).optional(),
  state: jsonObjectSchema.optional(),
  outputData: z.json().optional(),
  currentStep: z.string().max(120).nullable().optional(),
  errorMessage: z.string().max(4000).nullable().optional(),
  eventType: z.string().trim().min(1).max(120).optional(),
  eventKey: z.string().trim().min(1).max(240).optional(),
}).strict().refine((value) => Object.keys(value).some((key) => key !== "eventType" && key !== "eventKey"), {
  message: "At least one workflow field must be updated",
});

export const workflowStepCreateSchema = z.object({
  stepKey: z.string().trim().min(1).max(120),
  status: z.enum(stepStatuses),
  input: jsonObjectSchema.optional(),
  output: jsonObjectSchema.optional(),
  error: z.string().trim().max(4000).optional(),
  eventKey: z.string().trim().min(1).max(240),
}).strict().refine((value) => value.status !== "FAILED" || Boolean(value.error), {
  path: ["error"],
  message: "An error description is required for a failed step",
});

export const agentRunCreateSchema = z.object({
  agentName: z.string().trim().min(2).max(120),
  input: z.json(),
  status: z.enum(["RUNNING", "COMPLETED", "FAILED", "SKIPPED"]).default("RUNNING"),
  output: z.json().optional(),
  executionMetadata: jsonObjectSchema.optional(),
  errorMessage: z.string().max(4000).optional(),
}).strict();

export const agentRunUpdateSchema = z.object({
  status: z.enum(["COMPLETED", "FAILED", "SKIPPED"]),
  output: z.json().optional(),
  executionMetadata: jsonObjectSchema.optional(),
  errorMessage: z.string().max(4000).optional(),
}).strict().refine((value) => value.status !== "FAILED" || Boolean(value.errorMessage), {
  path: ["errorMessage"],
  message: "An error description is required for a failed agent run",
});

export const workflowApprovalSchema = z.object({
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(2).max(5000),
  requestType: z.enum(["PROJECT", "PROJECT_PLAN", "BUDGET", "RESOURCE_ALLOCATION", "LEAVE", "RECRUITMENT", "TASK_REVIEW", "RELEASE", "PERMISSION_CHANGE", "GENERAL"]),
  requestData: jsonObjectSchema.optional(),
}).strict();

export const workflowAssignmentApplySchema = z.object({
  approvalId: z.string().trim().min(1),
}).strict();
