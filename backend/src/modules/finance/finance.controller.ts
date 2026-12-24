import type { NextFunction, Request, Response } from "express";
import { getPathParam } from "../../shared/request-params";
import * as service from "./finance.service";
import {
  budgetSchema,
  budgetUpdateSchema,
  expenseDecisionSchema,
  expenseSchema,
  invoiceCreateSchema,
  invoiceStatusSchema,
  payrollCreateSchema,
  payrollStatusSchema,
  transactionSchema,
  transactionStatusSchema,
} from "./finance.validation";

export async function overview(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.getFinanceOverview(req.user!)); } catch (error) { next(error); }
}
export async function budgetsList(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listBudgets(req.user!)); } catch (error) { next(error); }
}
export async function budgetSet(req: Request, res: Response, next: NextFunction) {
  try { res.status(201).json(await service.setProjectBudget(budgetSchema.parse(req.body), req.user!)); } catch (error) { next(error); }
}
export async function budgetUpdate(req: Request, res: Response, next: NextFunction) {
  try {
    const input = budgetUpdateSchema.parse(req.body);
    res.json(await service.setProjectBudget({
      projectId: getPathParam(req, "projectId"),
      ...input,
    }, req.user!));
  } catch (error) { next(error); }
}
export async function expensesList(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listExpenses(req.user!)); } catch (error) { next(error); }
}
export async function expenseSubmit(req: Request, res: Response, next: NextFunction) {
  try { res.status(201).json(await service.submitExpense(expenseSchema.parse(req.body), req.user!)); } catch (error) { next(error); }
}
export async function expenseReview(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await service.reviewExpense(getPathParam(req, "id"), expenseDecisionSchema.parse(req.body), req.user!));
  } catch (error) { next(error); }
}
export async function invoicesList(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listInvoices(req.user!)); } catch (error) { next(error); }
}
export async function invoiceCreate(req: Request, res: Response, next: NextFunction) {
  try { res.status(201).json(await service.createInvoice(invoiceCreateSchema.parse(req.body), req.user!)); } catch (error) { next(error); }
}
export async function invoiceStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const input = invoiceStatusSchema.parse(req.body);
    res.json(await service.updateInvoiceStatus(getPathParam(req, "id"), input.status, req.user!));
  } catch (error) { next(error); }
}
export async function transactionsList(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listTransactions(req.user!)); } catch (error) { next(error); }
}
export async function transactionCreate(req: Request, res: Response, next: NextFunction) {
  try { res.status(201).json(await service.recordTransaction(transactionSchema.parse(req.body), req.user!)); } catch (error) { next(error); }
}
export async function transactionStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const input = transactionStatusSchema.parse(req.body);
    res.json(await service.updateTransactionStatus(getPathParam(req, "id"), input.status, req.user!));
  } catch (error) { next(error); }
}
export async function payrollList(req: Request, res: Response, next: NextFunction) {
  try { res.json(await service.listPayroll(req.user!)); } catch (error) { next(error); }
}
export async function payrollCreate(req: Request, res: Response, next: NextFunction) {
  try { res.status(201).json(await service.createPayroll(payrollCreateSchema.parse(req.body), req.user!)); } catch (error) { next(error); }
}
export async function payrollStatus(req: Request, res: Response, next: NextFunction) {
  try {
    const input = payrollStatusSchema.parse(req.body);
    res.json(await service.updatePayrollStatus(getPathParam(req, "id"), input.status, req.user!));
  } catch (error) { next(error); }
}
