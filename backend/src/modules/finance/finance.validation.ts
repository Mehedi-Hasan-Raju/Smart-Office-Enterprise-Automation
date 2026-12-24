import { z } from "zod";

const money = z.number().finite().positive().max(1_000_000_000);
const currency = z.string().regex(/^[A-Z]{3}$/).default("USD");

export const budgetSchema = z.object({
  projectId: z.string().min(1).max(100),
  amount: money,
  currency,
}).strict();
export const budgetUpdateSchema = z.object({
  amount: money,
  currency,
}).strict();

export const expenseSchema = z.object({
  projectId: z.string().min(1).max(100).optional(),
  category: z.string().trim().min(2).max(100),
  description: z.string().max(3000).optional(),
  amount: money,
  currency,
  incurredAt: z.coerce.date(),
}).strict();

export const expenseDecisionSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
  comment: z.string().trim().min(2).max(2000).optional(),
}).strict().refine((value) => value.status !== "REJECTED" || Boolean(value.comment), {
  path: ["comment"],
  message: "A rejection comment is required",
});

export const invoiceCreateSchema = z.object({
  projectId: z.string().min(1).max(100),
  invoiceNumber: z.string().trim().min(2).max(80),
  customerName: z.string().trim().min(2).max(200),
  amount: money,
  currency,
  issuedAt: z.coerce.date(),
  dueAt: z.coerce.date(),
}).strict().refine((value) => value.dueAt >= value.issuedAt, {
  path: ["dueAt"],
  message: "Invoice due date must be on or after the issue date",
});

export const invoiceStatusSchema = z.object({
  status: z.enum(["SENT", "PAID", "OVERDUE", "VOID"]),
}).strict();

export const transactionSchema = z.object({
  projectId: z.string().min(1).max(100).optional(),
  invoiceId: z.string().min(1).max(100).optional(),
  type: z.enum(["DEBIT", "CREDIT"]),
  amount: money,
  currency,
  reference: z.string().trim().min(2).max(120).optional(),
  occurredAt: z.coerce.date().optional(),
}).strict();

export const transactionStatusSchema = z.object({
  status: z.enum(["COMPLETED", "FAILED", "REVERSED"]),
}).strict();

export const payrollCreateSchema = z.object({
  employeeId: z.string().min(1).max(100),
  periodStart: z.coerce.date(),
  periodEnd: z.coerce.date(),
  grossAmount: money,
  netAmount: money,
  currency,
}).strict().refine((value) => value.periodEnd >= value.periodStart, {
  path: ["periodEnd"],
  message: "Payroll period end must be on or after the start",
}).refine((value) => value.netAmount <= value.grossAmount, {
  path: ["netAmount"],
  message: "Net pay cannot exceed gross pay",
});

export const payrollStatusSchema = z.object({
  status: z.enum(["APPROVED", "PAID"]),
}).strict();
