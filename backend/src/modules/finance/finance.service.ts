import { Prisma, type InvoiceStatus, type PayrollStatus, type TransactionStatus } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";
import { recordWorkflowEvent } from "../../shared/workflow-events";

type Actor = { id: string; roles: string[] };
const financeRoles = ["CEO", "ADMIN", "FINANCE_MANAGER"];

function canManageFinance(actor: Actor) {
  return actor.roles.some((role) => financeRoles.includes(role));
}

async function assertProjectAccess(projectId: string, actor: Actor) {
  if (canManageFinance(actor)) return;
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: actor.id } },
    select: { projectId: true },
  });
  if (!member) throw new HttpError(404, "Project not found");
}

export async function getFinanceOverview(actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  const [budget, approvedExpenses, revenue, pendingExpenses, unpaidInvoices] = await Promise.all([
    prisma.budget.aggregate({ _sum: { amount: true } }),
    prisma.expense.aggregate({ where: { status: { in: ["APPROVED", "PAID"] } }, _sum: { amount: true } }),
    prisma.transaction.aggregate({
      where: { type: "CREDIT", status: "COMPLETED" },
      _sum: { amount: true },
    }),
    prisma.expense.count({ where: { status: "PENDING" } }),
    prisma.invoice.count({ where: { status: { in: ["SENT", "OVERDUE"] } } }),
  ]);
  return {
    budgetTotal: budget._sum.amount?.toString() ?? "0",
    expenseTotal: approvedExpenses._sum.amount?.toString() ?? "0",
    revenueTotal: revenue._sum.amount?.toString() ?? "0",
    pendingExpenses,
    unpaidInvoices,
  };
}

export async function listBudgets(actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  return prisma.budget.findMany({
    include: { project: { select: { id: true, code: true, name: true, status: true } } },
    orderBy: { updatedAt: "desc" },
  });
}

export async function setProjectBudget(input: { projectId: string; amount: number; currency: string }, actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  const project = await prisma.project.findUnique({ where: { id: input.projectId }, select: { id: true } });
  if (!project) throw new HttpError(404, "Project not found");
  const approvals = await prisma.approvalRequest.findMany({
    where: {
      requestType: "BUDGET",
      relatedEntityType: "Project",
      relatedEntityId: input.projectId,
      status: "APPROVED",
      appliedAt: null,
    },
    select: { id: true, requestData: true },
  });
  const approval = approvals.find(({ requestData }) =>
    requestData !== null &&
    typeof requestData === "object" &&
    !Array.isArray(requestData) &&
    requestData.amount === input.amount &&
    requestData.currency === input.currency,
  );
  if (!approval) throw new HttpError(409, "An approved budget request linked to this project is required");

  return prisma.$transaction(async (tx) => {
    const budget = await tx.budget.upsert({
      where: { projectId: input.projectId },
      create: { ...input, createdById: actor.id },
      update: { amount: input.amount, currency: input.currency },
    });
    await tx.project.update({ where: { id: input.projectId }, data: { budget: input.amount } });
    const consumed = await tx.approvalRequest.updateMany({
      where: { id: approval.id, status: "APPROVED", appliedAt: null },
      data: { appliedAt: new Date() },
    });
    if (consumed.count !== 1) throw new HttpError(409, "Budget approval has already been applied");
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "PROJECT_BUDGET_SET",
        entityType: "Budget",
        entityId: budget.id,
        metadata: { projectId: input.projectId, amount: input.amount, approvalId: approval.id },
      },
    });
    return budget;
  });
}

export async function listExpenses(actor: Actor) {
  return prisma.expense.findMany({
    where: canManageFinance(actor) ? undefined : { submittedById: actor.id },
    include: {
      project: { select: { id: true, code: true, name: true } },
      submittedBy: { select: { id: true, name: true } },
      approvedBy: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function submitExpense(input: {
  projectId?: string;
  category: string;
  description?: string;
  amount: number;
  currency: string;
  incurredAt: Date;
}, actor: Actor) {
  if (input.projectId) await assertProjectAccess(input.projectId, actor);
  return prisma.$transaction(async (tx) => {
    const expense = await tx.expense.create({
      data: {
        ...input,
        submittedById: actor.id,
        incurredAt: new Date(Date.UTC(input.incurredAt.getUTCFullYear(), input.incurredAt.getUTCMonth(), input.incurredAt.getUTCDate())),
      },
    });
    const audit = await tx.auditLog.create({
      data: { actorId: actor.id, action: "EXPENSE_SUBMITTED", entityType: "Expense", entityId: expense.id },
    });
    await recordWorkflowEvent(tx, {
      eventType: "EXPENSE_SUBMITTED",
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        userId: actor.id,
        ...(expense.projectId ? { projectId: expense.projectId } : {}),
        entityType: "Expense",
        entityId: expense.id,
        title: "Expense submitted",
        notificationBody: `Your ${expense.category} expense is awaiting review.`,
      },
    });
    return expense;
  });
}

export async function reviewExpense(
  id: string,
  decision: { status: "APPROVED" | "REJECTED"; comment?: string },
  actor: Actor,
) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  return prisma.$transaction(async (tx) => {
    const expense = await tx.expense.findUnique({ where: { id } });
    if (!expense) throw new HttpError(404, "Expense not found");
    if (expense.status !== "PENDING") throw new HttpError(409, "Expense has already been reviewed");
    if (expense.submittedById === actor.id) throw new HttpError(403, "You cannot review your own expense");

    if (decision.status === "APPROVED" && expense.projectId) {
      const [budget, spent] = await Promise.all([
        tx.budget.findUnique({ where: { projectId: expense.projectId }, select: { amount: true } }),
        tx.expense.aggregate({
          where: {
            projectId: expense.projectId,
            status: { in: ["APPROVED", "PAID"] },
            id: { not: id },
          },
          _sum: { amount: true },
        }),
      ]);
      const currentSpend = spent._sum.amount ?? new Prisma.Decimal(0);
      if (!budget || currentSpend.plus(expense.amount).greaterThan(budget.amount)) {
        throw new HttpError(409, "Expense exceeds the approved project budget");
      }
    }

    const updatedCount = await tx.expense.updateMany({
      where: { id, status: "PENDING" },
      data: {
        status: decision.status,
        approvedById: actor.id,
        approvedAt: new Date(),
      },
    });
    if (updatedCount.count !== 1) throw new HttpError(409, "Expense was reviewed concurrently");
    const updated = await tx.expense.findUniqueOrThrow({ where: { id } });
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `EXPENSE_${decision.status}`,
        entityType: "Expense",
        entityId: id,
        metadata: { comment: decision.comment },
      },
    });
    await recordWorkflowEvent(tx, {
      eventType: `EXPENSE_${decision.status}`,
      idempotencyKey: `expense:${id}:reviewed`,
      payload: {
        userId: expense.submittedById,
        ...(expense.projectId ? { projectId: expense.projectId } : {}),
        entityType: "Expense",
        entityId: id,
        title: `Expense ${decision.status.toLowerCase()}`,
        notificationBody: decision.comment ?? `Your expense was ${decision.status.toLowerCase()}.`,
      },
    });
    return updated;
  });
}

export async function listInvoices(actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  return prisma.invoice.findMany({
    include: { project: { select: { id: true, code: true, name: true } } },
    orderBy: { issuedAt: "desc" },
  });
}

export async function createInvoice(input: {
  projectId: string;
  invoiceNumber: string;
  customerName: string;
  amount: number;
  currency: string;
  issuedAt: Date;
  dueAt: Date;
}, actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  await assertProjectAccess(input.projectId, actor);
  return prisma.$transaction(async (tx) => {
    const invoice = await tx.invoice.create({ data: input });
    const audit = await tx.auditLog.create({
      data: { actorId: actor.id, action: "INVOICE_CREATED", entityType: "Invoice", entityId: invoice.id },
    });
    await recordWorkflowEvent(tx, {
      eventType: "INVOICE_CREATED",
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        projectId: invoice.projectId,
        entityType: "Invoice",
        entityId: invoice.id,
        title: "Invoice created",
        notificationBody: invoice.invoiceNumber,
      },
    });
    return invoice;
  });
}

export async function updateInvoiceStatus(id: string, status: InvoiceStatus, actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  const invoice = await prisma.invoice.findUnique({ where: { id } });
  if (!invoice) throw new HttpError(404, "Invoice not found");
  const allowed: Record<string, string[]> = {
    DRAFT: ["SENT", "VOID"],
    SENT: ["PAID", "OVERDUE", "VOID"],
    OVERDUE: ["PAID", "VOID"],
    PAID: [],
    VOID: [],
  };
  if (!allowed[invoice.status]?.includes(status)) {
    throw new HttpError(409, `Invoice cannot transition from ${invoice.status} to ${status}`);
  }
  return prisma.$transaction(async (tx) => {
    const changed = await tx.invoice.updateMany({
      where: { id, status: invoice.status },
      data: { status },
    });
    if (changed.count !== 1) throw new HttpError(409, "Invoice status changed while this update was being applied");
    const updated = await tx.invoice.findUniqueOrThrow({ where: { id } });
    const audit = await tx.auditLog.create({
      data: { actorId: actor.id, action: `INVOICE_${status}`, entityType: "Invoice", entityId: id },
    });
    await recordWorkflowEvent(tx, {
      eventType: `INVOICE_${status}`,
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        projectId: invoice.projectId,
        entityType: "Invoice",
        entityId: id,
        title: "Invoice status updated",
        notificationBody: `${invoice.invoiceNumber}: ${status.toLowerCase()}.`,
      },
    });
    return updated;
  });
}

export async function listTransactions(actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  return prisma.transaction.findMany({
    include: {
      project: { select: { id: true, code: true, name: true } },
      invoice: { select: { id: true, invoiceNumber: true, status: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function recordTransaction(input: {
  projectId?: string;
  invoiceId?: string;
  type: "DEBIT" | "CREDIT";
  amount: number;
  currency: string;
  reference?: string;
  occurredAt?: Date;
}, actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  if (input.projectId) await assertProjectAccess(input.projectId, actor);
  if (input.invoiceId && !await prisma.invoice.findUnique({ where: { id: input.invoiceId }, select: { id: true } })) {
    throw new HttpError(404, "Invoice not found");
  }
  return prisma.$transaction(async (tx) => {
    const transaction = await tx.transaction.create({ data: { ...input, status: "PENDING" } });
    const audit = await tx.auditLog.create({
      data: { actorId: actor.id, action: "TRANSACTION_RECORDED", entityType: "Transaction", entityId: transaction.id },
    });
    await recordWorkflowEvent(tx, {
      eventType: "TRANSACTION_RECORDED",
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        ...(transaction.projectId ? { projectId: transaction.projectId } : {}),
        entityType: "Transaction",
        entityId: transaction.id,
        title: "Transaction recorded",
      },
    });
    return transaction;
  });
}

export async function updateTransactionStatus(id: string, status: TransactionStatus, actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  const transaction = await prisma.transaction.findUnique({ where: { id } });
  if (!transaction) throw new HttpError(404, "Transaction not found");
  const allowed: Record<string, string[]> = {
    PENDING: ["COMPLETED", "FAILED"],
    FAILED: ["PENDING"],
    COMPLETED: ["REVERSED"],
    REVERSED: [],
  };
  if (!allowed[transaction.status]?.includes(status)) {
    throw new HttpError(409, `Transaction cannot transition from ${transaction.status} to ${status}`);
  }
  return prisma.$transaction(async (tx) => {
    const changed = await tx.transaction.updateMany({
      where: { id, status: transaction.status },
      data: { status },
    });
    if (changed.count !== 1) throw new HttpError(409, "Transaction status changed while this update was being applied");
    const updated = await tx.transaction.findUniqueOrThrow({ where: { id } });
    const audit = await tx.auditLog.create({
      data: { actorId: actor.id, action: `TRANSACTION_${status}`, entityType: "Transaction", entityId: id },
    });
    await recordWorkflowEvent(tx, {
      eventType: `TRANSACTION_${status}`,
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        ...(transaction.projectId ? { projectId: transaction.projectId } : {}),
        entityType: "Transaction",
        entityId: id,
        title: "Transaction status updated",
      },
    });
    return updated;
  });
}

export async function listPayroll(actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  return prisma.payroll.findMany({
    include: { employee: { include: { user: { select: { id: true, name: true, email: true } } } } },
    orderBy: { periodStart: "desc" },
  });
}

export async function createPayroll(input: {
  employeeId: string;
  periodStart: Date;
  periodEnd: Date;
  grossAmount: number;
  netAmount: number;
  currency: string;
}, actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  const employee = await prisma.employee.findUnique({ where: { id: input.employeeId }, select: { id: true } });
  if (!employee) throw new HttpError(404, "Employee not found");
  return prisma.payroll.create({
    data: {
      ...input,
      periodStart: new Date(Date.UTC(input.periodStart.getUTCFullYear(), input.periodStart.getUTCMonth(), input.periodStart.getUTCDate())),
      periodEnd: new Date(Date.UTC(input.periodEnd.getUTCFullYear(), input.periodEnd.getUTCMonth(), input.periodEnd.getUTCDate())),
    },
  });
}

export async function updatePayrollStatus(id: string, status: PayrollStatus, actor: Actor) {
  if (!canManageFinance(actor)) throw new HttpError(403, "Finance permissions are required");
  const payroll = await prisma.payroll.findUnique({ where: { id } });
  if (!payroll) throw new HttpError(404, "Payroll record not found");
  const allowed: Record<string, string[]> = { DRAFT: ["APPROVED"], APPROVED: ["PAID"], PAID: [] };
  if (!allowed[payroll.status]?.includes(status)) {
    throw new HttpError(409, `Payroll cannot transition from ${payroll.status} to ${status}`);
  }
  const updated = await prisma.payroll.update({ where: { id }, data: { status } });
  await prisma.auditLog.create({
    data: { actorId: actor.id, action: `PAYROLL_${status}`, entityType: "Payroll", entityId: id },
  });
  return updated;
}
