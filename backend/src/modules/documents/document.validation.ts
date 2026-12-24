import { z } from "zod";

export const documentCreateSchema = z.object({
  title: z.string().trim().min(2).max(200),
  content: z.string().trim().min(1).max(100_000),
  source: z.string().trim().max(500).optional(),
  projectId: z.string().min(1).max(100).optional(),
}).strict();

export const documentSearchSchema = z.object({
  query: z.string().trim().min(2).max(500),
  projectId: z.string().min(1).max(100).optional(),
  take: z.coerce.number().int().min(1).max(50).default(10),
}).strict();
