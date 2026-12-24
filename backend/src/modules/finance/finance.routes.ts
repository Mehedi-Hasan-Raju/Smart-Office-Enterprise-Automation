import { Router } from "express";
import { authenticate, allowPermissions } from "../../middleware/authenticate";
import * as controller from "./finance.controller";

const router = Router();
router.use(authenticate);
router.get("/overview", allowPermissions("finance:read"), controller.overview);
router.get("/budgets", allowPermissions("finance:read"), controller.budgetsList);
router.put("/budgets/:projectId", allowPermissions("finance:write"), controller.budgetUpdate);
router.get("/expenses", allowPermissions("finance:expense:read"), controller.expensesList);
router.post("/expenses", allowPermissions("finance:expense:submit"), controller.expenseSubmit);
router.patch("/expenses/:id/decision", allowPermissions("finance:write"), controller.expenseReview);
router.get("/invoices", allowPermissions("finance:read"), controller.invoicesList);
router.post("/invoices", allowPermissions("finance:write"), controller.invoiceCreate);
router.patch("/invoices/:id/status", allowPermissions("finance:write"), controller.invoiceStatus);
router.get("/transactions", allowPermissions("finance:read"), controller.transactionsList);
router.post("/transactions", allowPermissions("finance:write"), controller.transactionCreate);
router.patch("/transactions/:id/status", allowPermissions("finance:write"), controller.transactionStatus);
router.get("/payroll", allowPermissions("finance:payroll:read"), controller.payrollList);
router.post("/payroll", allowPermissions("finance:payroll:write"), controller.payrollCreate);
router.patch("/payroll/:id/status", allowPermissions("finance:payroll:write"), controller.payrollStatus);

export default router;
