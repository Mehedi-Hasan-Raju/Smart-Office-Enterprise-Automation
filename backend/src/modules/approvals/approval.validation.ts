import { z } from "zod";

export const createApprovalSchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().max(5000).optional(),
  requestType: z.enum([
    "PROJECT",
    "BUDGET",
    "RESOURCE_ALLOCATION",
    "LEAVE",
    "RECRUITMENT",
    "TASK_REVIEW",
    "RELEASE",
    "PERMISSION_CHANGE",
    "GENERAL",
  ]).default("GENERAL"),
  relatedEntityType: z.string().min(1).max(100).optional(),
  relatedEntityId: z.string().min(1).max(100).optional(),
}).strict();

export const decisionSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
  comment: z.string().max(2000).optional(),
}).strict().superRefine((decision, context) => {
  if (decision.status === "REJECTED" && !decision.comment?.trim()) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["comment"], message: "A rejection comment is required" });
  }
});
