import { z } from "zod";

export const departmentSchema = z.object({
  name: z.string().trim().min(2).max(120),
  companyId: z.string().min(1).max(100).nullable().optional(),
}).strict();

export const companySchema = z.object({
  name: z.string().trim().min(2).max(160),
  currency: z.string().trim().length(3).toUpperCase().default("USD"),
}).strict();

export const companyUpdateSchema = z.object({
  name: z.string().trim().min(2).max(160).optional(),
  currency: z.string().trim().length(3).toUpperCase().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

export const rolePermissionsSchema = z.object({
  permissionIds: z.array(z.string().min(1).max(100)).max(200),
  approvalId: z.string().min(1).max(100),
}).strict();

export const userRoleSchema = z.object({
  approvalId: z.string().min(1).max(100),
}).strict();

export const userStatusSchema = z.object({
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"]),
}).strict();

export const agentCreateSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).optional(),
  systemPrompt: z.string().min(1).max(20000),
}).strict();

export const agentUpdateSchema = z.object({
  description: z.string().trim().max(2000).nullable().optional(),
  systemPrompt: z.string().min(1).max(20000).optional(),
  isActive: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0);

export const agentToolSchema = z.object({
  permissionKey: z.string().trim().min(3).max(120),
  inputSchema: z.record(z.string(), z.json()),
  isActive: z.boolean().default(true),
}).strict();
