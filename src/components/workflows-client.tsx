"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { apiPost } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { Button, DataState, Field, Form, Modal, Notice, SelectField, TextArea } from "./primitives";
import { formatDate, ModulePage, RecordsTable, StatusPill, Tabs, useSessionUser } from "./workspace-kit";
import type { Column } from "./workspace-kit";

type Workflow = { id: string; name: string; version: number; isActive: boolean };
type WorkflowStep = { id: string; stepKey: string; status: string; error?: string | null };
type WorkflowRun = { id: string; workflowId: string; entityType: string; entityId: string; status: string; createdAt: string; workflow?: Workflow; steps?: WorkflowStep[] };
const entityTypes = ["Project", "Task", "LeaveRequest", "Expense", "Invoice"];
const statuses = ["RUNNING", "WAITING_APPROVAL", "COMPLETED", "FAILED", "SKIPPED"];

export function WorkflowsClient() {
  const [active, setActive] = useState("definitions");
  const [creating, setCreating] = useState(false);
  const [startWorkflow, setStartWorkflow] = useState<Workflow | null>(null);
  const [selectedRun, setSelectedRun] = useState<WorkflowRun | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const user = useSessionUser();
  const definitions = useResource<Workflow[]>("/workflows", active === "definitions");
  const runs = useResource<WorkflowRun[]>("/workflows/runs", active === "runs");
  const resource = active === "definitions" ? definitions : runs;
  const canWrite = user?.permissions.includes("workflow:write") ?? false;

  async function createWorkflow(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await apiPost("/workflows", { name: String(form.get("name")).trim(), version: Number(form.get("version")) });
      setCreating(false);
      definitions.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create workflow");
    } finally {
      setSaving(false);
    }
  }

  async function launchRun(workflow: Workflow, event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      const stateText = String(form.get("state") || "{}");
      const state: unknown = JSON.parse(stateText);
      if (typeof state !== "object" || state === null || Array.isArray(state)) throw new Error("Workflow state must be a JSON object.");
      const idempotencyKey = crypto.randomUUID();
      await apiPost(`/workflows/${encodeURIComponent(workflow.id)}/runs`, {
        entityType: String(form.get("entityType")),
        entityId: String(form.get("entityId")).trim(),
        state,
      }, { "Idempotency-Key": idempotencyKey });
      setStartWorkflow(null);
      runs.reload();
      setActive("runs");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not start workflow");
    } finally {
      setSaving(false);
    }
  }

  async function runAction(run: WorkflowRun, action: "pause" | "resume" | "cancel" | "complete") {
    try {
      await apiPost(`/workflows/runs/${encodeURIComponent(run.id)}/${action}`);
      runs.reload();
      setSelectedRun(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} workflow`);
    }
  }

  async function requestApproval(run: WorkflowRun) {
    const title = window.prompt("Approval title:");
    if (!title?.trim()) return;
    const description = window.prompt("Describe what needs approval:");
    if (!description?.trim()) return;
    try {
      await apiPost(`/workflows/runs/${encodeURIComponent(run.id)}/approvals`, { title: title.trim(), description: description.trim() });
      runs.reload();
      setSelectedRun(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not request approval");
    }
  }

  const workflowColumns: Column<Workflow>[] = [
    { label: "Workflow", render: (row) => <span className="font-medium text-slate-800">{row.name}</span> },
    { label: "Version", render: (row) => row.version },
    { label: "Status", render: (row) => <StatusPill status={row.isActive ? "ACTIVE" : "INACTIVE"} /> },
    { label: "Action", render: (row) => row.isActive && canWrite ? <Button variant="secondary" onClick={() => { setError(""); setStartWorkflow(row); }}>Start run</Button> : "—" },
  ];
  const runColumns: Column<WorkflowRun>[] = [
    { label: "Run", render: (row) => <button onClick={() => setSelectedRun(row)} className="text-left font-medium text-slate-800 hover:text-blue-700">{row.workflow?.name ?? "Workflow"}<span className="mt-1 block text-[10px] font-normal text-slate-400">{row.entityType} · {row.entityId}</span></button> },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Steps", render: (row) => `${row.steps?.filter((step) => ["COMPLETED", "SKIPPED"].includes(step.status)).length ?? 0}/${row.steps?.length ?? 0}` },
    { label: "Started", render: (row) => formatDate(row.createdAt) },
  ];

  return <ModulePage title="Workflows" description="Start and monitor structured operations with explicit approvals and run history." action={active === "definitions" && canWrite ? <Button onClick={() => { setError(""); setCreating(true); }}><Plus size={15} /> New workflow</Button> : undefined}>
    <Tabs values={[{ id: "definitions", label: "Definitions" }, { id: "runs", label: "Runs" }]} active={active} onChange={(next) => { setActive(next); setError(""); }} />
    {error && <div className="mb-4"><Notice>{error}</Notice></div>}
    <section className="rounded-lg border border-[var(--line)] bg-white p-4">
      {active === "definitions" && <RecordsTable rows={definitions.data ?? []} columns={workflowColumns} loading={definitions.loading} error={definitions.error} onRetry={definitions.reload} emptyText="No workflow definitions are available." />}
      {active === "runs" && <RecordsTable rows={runs.data ?? []} columns={runColumns} loading={runs.loading} error={runs.error} onRetry={runs.reload} emptyText="No workflow runs yet." />}
    </section>
    {creating && <Modal title="Create workflow definition" onClose={() => setCreating(false)}>
      <Form onSubmit={(event) => void createWorkflow(event)} className="space-y-4">
        <Field label="Workflow name" name="name" required minLength={2} />
        <Field label="Version" name="version" type="number" min={1} defaultValue={1} required />
        {error && <Notice>{error}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button><Button disabled={saving}>{saving ? "Creating…" : "Create workflow"}</Button></div>
      </Form>
    </Modal>}
    {startWorkflow && <Modal title={`Start ${startWorkflow.name}`} onClose={() => setStartWorkflow(null)}>
      <Form onSubmit={(event) => void launchRun(startWorkflow, event)} className="space-y-4">
        <SelectField label="Entity type" name="entityType" defaultValue="Project">{entityTypes.map((type) => <option key={type}>{type}</option>)}</SelectField>
        <Field label="Entity ID" name="entityId" required minLength={1} />
        <TextArea label="Initial state (JSON object)" name="state" defaultValue="{}" required />
        <p className="text-[10px] leading-5 text-slate-500">Each run uses a fresh idempotency key. Only start workflows for records you can access.</p>
        {error && <Notice>{error}</Notice>}
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setStartWorkflow(null)}>Cancel</Button><Button disabled={saving}>{saving ? "Starting…" : "Start run"}</Button></div>
      </Form>
    </Modal>}
    {selectedRun && <WorkflowRunDetails run={selectedRun} onClose={() => setSelectedRun(null)} onUpdated={runs.reload} onAction={(action) => void runAction(selectedRun, action)} onApproval={() => void requestApproval(selectedRun)} />}
  </ModulePage>;
}

function WorkflowRunDetails({ run, onClose, onUpdated, onAction, onApproval }: { run: WorkflowRun; onClose: () => void; onUpdated: () => void; onAction: (action: "pause" | "resume" | "cancel" | "complete") => void; onApproval: () => void }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const detail = useResource<WorkflowRun>(`/workflows/runs/${encodeURIComponent(run.id)}`);
  const row = detail.data ?? run;
  async function updateStep(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    const status = String(form.get("status"));
    try {
      await apiPost(`/workflows/runs/${encodeURIComponent(run.id)}/steps`, {
        stepKey: String(form.get("stepKey")).trim(),
        status,
        ...(status === "FAILED" ? { error: String(form.get("error")).trim() } : {}),
      });
      detail.reload();
      onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update workflow step");
    } finally {
      setSaving(false);
    }
  }
  return <Modal title={row.workflow?.name ?? "Workflow run"} onClose={onClose}>
    {error && <div className="mb-3"><Notice>{error}</Notice></div>}
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-slate-600">{row.entityType} · {row.entityId}</span><StatusPill status={row.status} /></div>
    <DataState loading={detail.loading} error={detail.error} onRetry={detail.reload}>
      <div className="space-y-2">{(row.steps ?? []).map((step) => <div key={step.id} className="flex items-center justify-between gap-3 rounded bg-slate-50 p-3 text-xs"><span>{step.stepKey}<span className="mt-1 block text-[10px] text-slate-400">{step.error ?? ""}</span></span><StatusPill status={step.status} /></div>)}</div>
    </DataState>
    {row.status === "RUNNING" && <Form onSubmit={(event) => void updateStep(event)} className="mt-4 grid gap-3 sm:grid-cols-2">
      <Field label="Step key" name="stepKey" required />
      <SelectField label="Step status" name="status" defaultValue="COMPLETED">{statuses.map((status) => <option key={status}>{status}</option>)}</SelectField>
      <Field label="Failure description (required for failed step)" name="error" className="sm:col-span-2" />
      <div className="flex justify-end sm:col-span-2"><Button disabled={saving}>{saving ? "Saving…" : "Update step"}</Button></div>
    </Form>}
    <div className="mt-5 flex flex-wrap gap-2 border-t border-[var(--line)] pt-4">
      {row.status === "RUNNING" && <><Button variant="secondary" onClick={() => onAction("pause")}>Pause</Button><Button variant="secondary" onClick={onApproval}>Request approval</Button><Button variant="secondary" onClick={() => onAction("complete")}>Complete</Button></>}
      {["PAUSED", "FAILED"].includes(row.status) && <Button variant="secondary" onClick={() => onAction("resume")}>Resume</Button>}
      {!["COMPLETED", "CANCELLED"].includes(row.status) && <Button variant="danger" onClick={() => onAction("cancel")}>Cancel run</Button>}
      <Button variant="ghost" onClick={onClose}>Close</Button>
    </div>
  </Modal>;
}
