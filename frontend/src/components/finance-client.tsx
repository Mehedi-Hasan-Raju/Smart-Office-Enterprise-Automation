"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { apiPatch, apiPost, apiPut } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { Button, Field, Form, Modal, Notice, SelectField, TextArea } from "./primitives";
import { formatDate, formatMoney, ModulePage, RecordsTable, StatusPill, Tabs, useSessionUser } from "./workspace-kit";
import type { Column } from "./workspace-kit";
import type { Employee, Project } from "./types";

type FinanceOverview = { budgetTotal: string; expenseTotal: string; revenueTotal: string; pendingExpenses: number; unpaidInvoices: number };
type Budget = { id: string; projectId: string; amount: string | number; currency: string; project?: { id: string; code: string; name: string; status: string } };
type Expense = { id: string; category: string; description?: string | null; amount: string | number; currency: string; status: string; incurredAt: string; project?: { name: string; code: string } | null; submittedBy?: { name: string } };
type Invoice = { id: string; invoiceNumber: string; customerName: string; amount: string | number; currency: string; status: string; issuedAt: string; dueAt: string; project?: { name: string; code: string } };
type Transaction = { id: string; type: string; amount: string | number; currency: string; status: string; reference?: string | null; occurredAt?: string | null; project?: { name: string } | null };
type Payroll = { id: string; status: string; grossAmount: string | number; netAmount: string | number; currency: string; periodStart: string; periodEnd: string; employee?: { user?: { name: string }; employeeCode: string } };

const financeTabs = [
  { id: "overview", label: "Overview" }, { id: "budgets", label: "Budgets" }, { id: "expenses", label: "Expenses" },
  { id: "invoices", label: "Invoices" }, { id: "transactions", label: "Transactions" }, { id: "payroll", label: "Payroll" },
];

export function FinanceClient() {
  const [active, setActive] = useState("overview");
  const [creating, setCreating] = useState(false);
  const [budgetTarget, setBudgetTarget] = useState<Budget | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const user = useSessionUser();
  const overview = useResource<FinanceOverview>("/finance/overview", active === "overview");
  const budgets = useResource<Budget[]>("/finance/budgets", active === "budgets");
  const expenses = useResource<Expense[]>("/finance/expenses", active === "expenses");
  const invoices = useResource<Invoice[]>("/finance/invoices", active === "invoices");
  const transactions = useResource<Transaction[]>("/finance/transactions", active === "transactions");
  const payroll = useResource<Payroll[]>("/finance/payroll", active === "payroll");
  const projects = useResource<Project[]>("/projects", creating || !!budgetTarget);
  const employees = useResource<Employee[]>("/employees", active === "payroll" || creating);
  const resource = active === "overview" ? overview : active === "budgets" ? budgets : active === "expenses" ? expenses : active === "invoices" ? invoices : active === "transactions" ? transactions : payroll;
  const canWrite = user?.permissions.includes("finance:write") ?? false;
  const canSubmitExpense = user?.permissions.includes("finance:expense:submit") ?? false;
  const canReadExpenses = user?.permissions.includes("finance:expense:read") ?? false;
  const canPayroll = user?.permissions.includes("finance:payroll:write") ?? false;
  const canFinanceRead = user?.permissions.includes("finance:read") ?? false;
  const visibleTabs = useMemo(() => financeTabs.filter((tab) =>
    tab.id === "expenses" ? canReadExpenses || canSubmitExpense
      : tab.id === "payroll" ? user?.permissions.includes("finance:payroll:read")
        : canFinanceRead,
  ), [canFinanceRead, canReadExpenses, canSubmitExpense, user]);
  useEffect(() => {
    if (user && !visibleTabs.some((tab) => tab.id === active)) setActive(visibleTabs[0]?.id ?? "overview");
  }, [active, user, visibleTabs]);
  const createLabel = active === "expenses" ? "Submit expense" : active === "invoices" ? "Create invoice" : active === "transactions" ? "Record transaction" : active === "payroll" ? "Create payroll" : "";
  const canCreate = active === "expenses" ? canSubmitExpense : active === "invoices" || active === "transactions" ? canWrite : active === "payroll" ? canPayroll : false;
  const pageAction = active === "budgets" && canWrite
    ? <Button onClick={() => { setError(""); setBudgetTarget({ id: "", projectId: "", amount: "", currency: "USD" }); }}><Plus size={15} /> Apply approved budget</Button>
    : canCreate ? <Button onClick={() => { setError(""); setCreating(true); }}><Plus size={15} />{createLabel}</Button> : undefined;

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      if (active === "expenses") {
        await apiPost("/finance/expenses", {
          projectId: String(form.get("projectId") || "") || undefined,
          category: String(form.get("category")).trim(),
          description: String(form.get("description") || ""),
          amount: Number(form.get("amount")),
          currency: String(form.get("currency")).toUpperCase(),
          incurredAt: String(form.get("incurredAt")),
        });
      } else if (active === "invoices") {
        await apiPost("/finance/invoices", {
          projectId: String(form.get("projectId")),
          invoiceNumber: String(form.get("invoiceNumber")).trim(),
          customerName: String(form.get("customerName")).trim(),
          amount: Number(form.get("amount")),
          currency: String(form.get("currency")).toUpperCase(),
          issuedAt: String(form.get("issuedAt")),
          dueAt: String(form.get("dueAt")),
        });
      } else if (active === "transactions") {
        await apiPost("/finance/transactions", {
          type: String(form.get("type")),
          amount: Number(form.get("amount")),
          currency: String(form.get("currency")).toUpperCase(),
          reference: String(form.get("reference") || "") || undefined,
          projectId: String(form.get("projectId") || "") || undefined,
          occurredAt: String(form.get("occurredAt") || "") || undefined,
        });
      } else {
        await apiPost("/finance/payroll", {
          employeeId: String(form.get("employeeId")),
          periodStart: String(form.get("periodStart")),
          periodEnd: String(form.get("periodEnd")),
          grossAmount: Number(form.get("grossAmount")),
          netAmount: Number(form.get("netAmount")),
          currency: String(form.get("currency")).toUpperCase(),
        });
      }
      setCreating(false);
      resource.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save finance record");
    } finally {
      setSaving(false);
    }
  }

  async function decideExpense(row: Expense, status: "APPROVED" | "REJECTED") {
    const comment = status === "REJECTED" ? window.prompt("Reason for rejection (required):")?.trim() : undefined;
    if (status === "REJECTED" && !comment) return;
    try {
      await apiPatch(`/finance/expenses/${encodeURIComponent(row.id)}/decision`, { status, ...(comment ? { comment } : {}) });
      expenses.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not review expense");
    }
  }

  async function updateStatus(path: string, status: string, reload: () => void) {
    try {
      await apiPatch(path, { status });
      reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update status");
    }
  }

  async function applyBudget(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!budgetTarget) return;
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      const projectId = budgetTarget.projectId || String(form.get("projectId") || "");
      if (!projectId) throw new Error("Select a project to apply the approved budget.");
      await apiPut(`/finance/budgets/${encodeURIComponent(projectId)}`, {
        amount: Number(form.get("amount")),
        currency: String(form.get("currency")).toUpperCase(),
      });
      setBudgetTarget(null);
      budgets.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not apply budget");
    } finally {
      setSaving(false);
    }
  }

  const budgetColumns: Column<Budget>[] = [
    { label: "Project", render: (row) => <><span className="font-medium text-slate-800">{row.project?.name ?? row.projectId}</span><span className="mt-1 block text-[10px] text-slate-400">{row.project?.code ?? ""}</span></> },
    { label: "Budget", render: (row) => formatMoney(row.amount, row.currency) },
    { label: "Project status", render: (row) => <StatusPill status={row.project?.status ?? "—"} /> },
    { label: "Action", render: (row) => canWrite ? <Button variant="secondary" onClick={() => { setError(""); setBudgetTarget(row); }}>Apply approved request</Button> : "—" },
  ];
  const expenseColumns: Column<Expense>[] = [
    { label: "Expense", render: (row) => <><span className="font-medium text-slate-800">{row.category}</span><span className="mt-1 block text-[10px] text-slate-400">{row.description ?? row.project?.name ?? "—"}</span></> },
    { label: "Amount", render: (row) => formatMoney(row.amount, row.currency) },
    { label: "Submitted by", render: (row) => row.submittedBy?.name ?? "—" },
    { label: "Date", render: (row) => formatDate(row.incurredAt) },
    { label: "Status / review", render: (row) => row.status === "PENDING" && canWrite ? <div className="flex items-center gap-1"><Button onClick={() => void decideExpense(row, "APPROVED")}>Approve</Button><Button variant="danger" onClick={() => void decideExpense(row, "REJECTED")}>Reject</Button></div> : <StatusPill status={row.status} /> },
  ];
  const invoiceColumns: Column<Invoice>[] = [
    { label: "Invoice", render: (row) => <><span className="font-medium text-slate-800">{row.invoiceNumber}</span><span className="mt-1 block text-[10px] text-slate-400">{row.customerName} · {row.project?.name ?? ""}</span></> },
    { label: "Amount", render: (row) => formatMoney(row.amount, row.currency) },
    { label: "Due", render: (row) => formatDate(row.dueAt) },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Update", render: (row) => canWrite && !["PAID", "VOID"].includes(row.status) ? <select aria-label={`Update invoice ${row.invoiceNumber}`} defaultValue={row.status} onChange={(event) => void updateStatus(`/finance/invoices/${encodeURIComponent(row.id)}/status`, event.target.value, invoices.reload)} className="h-8 rounded border border-[var(--line)] px-2 text-[10px]">{["SENT", "PAID", "OVERDUE", "VOID"].map((item) => <option key={item}>{item}</option>)}</select> : "—" },
  ];
  const transactionColumns: Column<Transaction>[] = [
    { label: "Transaction", render: (row) => <><span className="font-medium text-slate-800">{row.reference ?? row.type}</span><span className="mt-1 block text-[10px] text-slate-400">{row.project?.name ?? ""}</span></> },
    { label: "Type", render: (row) => row.type },
    { label: "Amount", render: (row) => formatMoney(row.amount, row.currency) },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Update", render: (row) => canWrite && !["REVERSED"].includes(row.status) ? <select aria-label="Update transaction status" defaultValue={row.status} onChange={(event) => void updateStatus(`/finance/transactions/${encodeURIComponent(row.id)}/status`, event.target.value, transactions.reload)} className="h-8 rounded border border-[var(--line)] px-2 text-[10px]">{(row.status === "PENDING" ? ["COMPLETED", "FAILED"] : row.status === "FAILED" ? ["PENDING"] : ["REVERSED"]).map((item) => <option key={item}>{item}</option>)}</select> : "—" },
  ];
  const payrollColumns: Column<Payroll>[] = [
    { label: "Employee", render: (row) => row.employee?.user?.name ?? row.employee?.employeeCode ?? "—" },
    { label: "Pay period", render: (row) => `${formatDate(row.periodStart)} – ${formatDate(row.periodEnd)}` },
    { label: "Gross / net", render: (row) => `${formatMoney(row.grossAmount, row.currency)} / ${formatMoney(row.netAmount, row.currency)}` },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Update", render: (row) => canPayroll && row.status !== "PAID" ? <select aria-label="Update payroll status" defaultValue={row.status} onChange={(event) => void updateStatus(`/finance/payroll/${encodeURIComponent(row.id)}/status`, event.target.value, payroll.reload)} className="h-8 rounded border border-[var(--line)] px-2 text-[10px]">{(row.status === "DRAFT" ? ["APPROVED"] : ["PAID"]).map((item) => <option key={item}>{item}</option>)}</select> : "—" },
  ];

  return <ModulePage title="Finance" description="Manage approved project budgets, spending, invoices and payroll." action={pageAction}>
    {visibleTabs.length > 0
      ? <Tabs values={visibleTabs} active={active} onChange={(next) => { setActive(next); setError(""); }} />
      : <Notice>You do not have permission to access finance modules.</Notice>}
    {error && <div className="mb-4"><Notice>{error}</Notice></div>}
    {active === "overview" && <FinanceOverviewView overview={overview.data} loading={overview.loading} error={overview.error} onRetry={overview.reload} />}
    {active === "budgets" && <section className="rounded-lg border border-[var(--line)] bg-white p-4"><RecordsTable rows={budgets.data ?? []} columns={budgetColumns} loading={budgets.loading} error={budgets.error} onRetry={budgets.reload} emptyText="No approved project budgets are available." /></section>}
    {active === "expenses" && <section className="rounded-lg border border-[var(--line)] bg-white p-4"><RecordsTable rows={expenses.data ?? []} columns={expenseColumns} loading={expenses.loading} error={expenses.error} onRetry={expenses.reload} emptyText={canReadExpenses ? "No expenses have been submitted." : "Expense records are not available."} /></section>}
    {active === "invoices" && <section className="rounded-lg border border-[var(--line)] bg-white p-4"><RecordsTable rows={invoices.data ?? []} columns={invoiceColumns} loading={invoices.loading} error={invoices.error} onRetry={invoices.reload} emptyText="No invoices are available." /></section>}
    {active === "transactions" && <section className="rounded-lg border border-[var(--line)] bg-white p-4"><RecordsTable rows={transactions.data ?? []} columns={transactionColumns} loading={transactions.loading} error={transactions.error} onRetry={transactions.reload} emptyText="No transactions are recorded." /></section>}
    {active === "payroll" && <section className="rounded-lg border border-[var(--line)] bg-white p-4"><RecordsTable rows={payroll.data ?? []} columns={payrollColumns} loading={payroll.loading} error={payroll.error} onRetry={payroll.reload} emptyText="No payroll records are available." /></section>}
    {creating && <Modal title={createLabel} onClose={() => setCreating(false)}>
      <Form onSubmit={(event) => void create(event)} className="grid gap-4 sm:grid-cols-2">
        {active === "expenses" && <>
          <Field label="Category" name="category" required minLength={2} />
          <Field label="Amount" name="amount" type="number" min="0.01" step="0.01" required />
          <Field label="Currency" name="currency" defaultValue="USD" maxLength={3} />
          <Field label="Incurred date" name="incurredAt" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
          <SelectField label="Project (optional)" name="projectId" defaultValue=""><option value="">No project</option>{(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}</SelectField>
          <TextArea label="Description" name="description" />
        </>}
        {active === "invoices" && <>
          <SelectField label="Project" name="projectId" required defaultValue=""><option value="" disabled>Select project</option>{(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}</SelectField>
          <Field label="Invoice number" name="invoiceNumber" required minLength={2} />
          <Field label="Customer" name="customerName" required minLength={2} />
          <Field label="Amount" name="amount" type="number" min="0.01" step="0.01" required />
          <Field label="Currency" name="currency" defaultValue="USD" maxLength={3} />
          <Field label="Issue date" name="issuedAt" type="date" required />
          <Field label="Due date" name="dueAt" type="date" required />
        </>}
        {active === "transactions" && <>
          <SelectField label="Type" name="type" defaultValue="DEBIT"><option>DEBIT</option><option>CREDIT</option></SelectField>
          <Field label="Amount" name="amount" type="number" min="0.01" step="0.01" required />
          <Field label="Currency" name="currency" defaultValue="USD" maxLength={3} />
          <Field label="Reference" name="reference" />
          <SelectField label="Project (optional)" name="projectId" defaultValue=""><option value="">No project</option>{(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}</SelectField>
          <Field label="Occurred date" name="occurredAt" type="date" />
        </>}
        {active === "payroll" && <>
          {!employees.error && employees.data
            ? <SelectField label="Employee" name="employeeId" required defaultValue=""><option value="" disabled>Select employee</option>{employees.data.map((employee) => <option key={employee.id} value={employee.id}>{employee.user?.name ?? employee.employeeCode}</option>)}</SelectField>
            : <Field label="Employee ID" name="employeeId" required />}
          <Field label="Period starts" name="periodStart" type="date" required />
          <Field label="Period ends" name="periodEnd" type="date" required />
          <Field label="Gross amount" name="grossAmount" type="number" min="0.01" step="0.01" required />
          <Field label="Net amount" name="netAmount" type="number" min="0.01" step="0.01" required />
          <Field label="Currency" name="currency" defaultValue="USD" maxLength={3} />
        </>}
        {error && <div className="sm:col-span-2"><Notice>{error}</Notice></div>}
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button><Button disabled={saving}>{saving ? "Saving…" : "Save"}</Button></div>
      </Form>
    </Modal>}
    {budgetTarget && <Modal title={`Set approved budget · ${budgetTarget.project?.name ?? ""}`} onClose={() => setBudgetTarget(null)}>
      <Form onSubmit={(event) => void applyBudget(event)} className="space-y-4">
        <Notice tone="info">This only applies a matching approved budget request for the selected project and amount.</Notice>
        {!budgetTarget.projectId && <SelectField label="Project" name="projectId" required defaultValue=""><option value="" disabled>Select project</option>{(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}</SelectField>}
        <Field label="Amount" name="amount" type="number" min="0.01" step="0.01" required defaultValue={String(budgetTarget.amount)} />
        <Field label="Currency" name="currency" defaultValue={budgetTarget.currency} maxLength={3} required />
        {error && <Notice>{error}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setBudgetTarget(null)}>Cancel</Button><Button disabled={saving}>{saving ? "Applying…" : "Apply budget"}</Button></div>
      </Form>
    </Modal>}
  </ModulePage>;
}

function FinanceOverviewView({ overview, loading, error, onRetry }: { overview: FinanceOverview | null; loading: boolean; error: string; onRetry: () => void }) {
  if (loading) return <p className="rounded-lg border border-[var(--line)] bg-white p-8 text-center text-xs text-slate-400">Loading finance summary…</p>;
  if (error) return <div className="rounded-lg border border-[var(--line)] bg-white p-4"><Notice>{error}</Notice><Button className="mt-3" variant="secondary" onClick={onRetry}>Try again</Button></div>;
  if (!overview) return <Notice>Finance summary is unavailable.</Notice>;
  const cards = [
    ["Budget amount sum (raw)", formatAggregate(overview.budgetTotal)],
    ["Approved expense sum (raw)", formatAggregate(overview.expenseTotal)],
    ["Revenue sum (raw)", formatAggregate(overview.revenueTotal)],
    ["Pending expenses", String(overview.pendingExpenses)],
    ["Unpaid invoices", String(overview.unpaidInvoices)],
  ];
  return <div>
    <Notice tone="info">Raw amount sums are not converted across currencies. Use the detailed ledgers and compare records in the same currency.</Notice>
    <div className="mt-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{cards.map(([label, value]) => <div key={label} className="rounded-lg border border-[var(--line)] bg-white p-5"><p className="text-xs text-slate-500">{label}</p><p className="mt-3 text-2xl font-semibold tracking-tight text-slate-900">{value}</p></div>)}</div>
  </div>;
}

function formatAggregate(value: string) {
  const amount = Number(value);
  return Number.isFinite(amount) ? new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(amount) : "—";
}
