import {z} from "zod";
export const createTaskSchema=z.object({title:z.string().min(2),description:z.string().optional(),projectId:z.string(),milestoneId:z.string().nullable().optional(),assigneeId:z.string().nullable().optional(),priority:z.enum(["LOW","MEDIUM","HIGH","URGENT"]).optional(),dueDate:z.coerce.date().optional(),sourceKey:z.string().trim().min(1).max(200).optional()});
export const updateTaskSchema=z.object({title:z.string().min(2).optional(),description:z.string().nullable().optional(),priority:z.enum(["LOW","MEDIUM","HIGH","URGENT"]).optional(),assigneeId:z.string().nullable().optional(),dueDate:z.coerce.date().nullable().optional()}).strict();
export const taskTransitionSchema=z.object({status:z.enum(["ASSIGNED","IN_PROGRESS","BLOCKED","REVIEW","REJECTED","QA_PENDING","QA_TESTING","BUG_REPORTED","REOPENED","QA_APPROVED","COMPLETED","CANCELLED"])}).strict();
export const taskCommentSchema=z.object({body:z.string().trim().min(1).max(5000)}).strict();
export const taskDependencySchema=z.object({dependsOnId:z.string().min(1).max(100)}).strict();
