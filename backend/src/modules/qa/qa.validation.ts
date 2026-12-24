import { z } from "zod";

export const testCaseCreateSchema = z.object({
  projectId: z.string().min(1).max(100),
  taskId: z.string().min(1).max(100).nullable().optional(),
  title: z.string().trim().min(2).max(200),
  preconditions: z.string().max(5000).nullable().optional(),
  steps: z.array(z.string().trim().min(1).max(1000)).min(1).max(100),
  expectedResult: z.string().trim().min(1).max(5000),
}).strict();

export const testCaseUpdateSchema = z.object({
  title: z.string().trim().min(2).max(200).optional(),
  preconditions: z.string().max(5000).nullable().optional(),
  steps: z.array(z.string().trim().min(1).max(1000)).min(1).max(100).optional(),
  expectedResult: z.string().trim().min(1).max(5000).optional(),
  status: z.enum(["ACTIVE", "ARCHIVED"]).optional(),
}).strict().refine((value) => Object.keys(value).length > 0, {
  message: "At least one field must be provided",
});

export const testRunCreateSchema = z.object({
  projectId: z.string().min(1).max(100),
  name: z.string().trim().min(2).max(200),
}).strict();

export const testResultSchema = z.object({
  testCaseId: z.string().min(1).max(100),
  status: z.enum(["PASS", "FAIL", "BLOCKED", "SKIPPED"]),
  notes: z.string().max(5000).optional(),
  bugTitle: z.string().trim().min(2).max(200).optional(),
  bugDescription: z.string().max(5000).optional(),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
}).strict().refine((value) => value.status !== "FAIL" || Boolean(value.bugTitle), {
  path: ["bugTitle"],
  message: "A bug title is required for a failed test",
});

export const bugCreateSchema = z.object({
  projectId: z.string().min(1).max(100),
  taskId: z.string().min(1).max(100).optional(),
  title: z.string().trim().min(2).max(200),
  description: z.string().max(5000).optional(),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("MEDIUM"),
}).strict();

export const bugUpdateSchema = z.object({
  status: z.enum(["TRIAGED", "IN_PROGRESS", "FIXED", "VERIFIED", "CLOSED"]),
  comment: z.string().trim().min(2).max(2000).optional(),
}).strict();
