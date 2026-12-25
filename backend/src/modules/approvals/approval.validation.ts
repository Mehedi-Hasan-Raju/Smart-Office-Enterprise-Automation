import { z } from "zod";

export const createApprovalSchema = z.object({
  title: z.string().min(3).max(200),
  description: z.string().max(5000).optional(),
  requestType: z.enum([
    "PROJECT",
    "PROJECT_PLAN",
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
  requestData: z.record(z.string(), z.json()).optional(),
}).strict().superRefine((request, context) => {
  if (request.requestType === "BUDGET") {
    const data = request.requestData;
    if (request.relatedEntityType !== "Project" || !request.relatedEntityId ||
        !data || typeof data.amount !== "number" || data.amount <= 0 ||
        typeof data.currency !== "string" || !/^[A-Z]{3}$/.test(data.currency)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["requestData"],
        message: "Budget approvals must identify a project and include amount and currency",
      });
    }
  }
  if (request.requestType === "PERMISSION_CHANGE" &&
      (!request.relatedEntityType || !request.relatedEntityId)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["relatedEntityId"],
      message: "Permission-change approvals must identify the target role or user",
    });
  }
});

export const decisionSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
  comment: z.string().max(2000).optional(),
}).strict().superRefine((decision, context) => {
  if (decision.status === "REJECTED" && !decision.comment?.trim()) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["comment"], message: "A rejection comment is required" });
  }
});
