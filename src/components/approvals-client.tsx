"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { apiPatch, apiPost } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { Button, Field, Form, Modal, Notice, SelectField, TextArea } from "./primitives";
import { formatDate, ModulePage, RecordsTable, StatusPill, useSessionUser } from "./workspace-kit";
import type { Column } from "./workspace-kit";

type Approval = {
  id: string;
  title: string;
  description?: string | null;
  requestType: string;
  status: string;
  requiredRole: string;
  requestedBy: string;
  createdAt: string;
  relatedEntityType?: string | null;
  relatedEntityId?: string | null;
  requester?: { name: string };
};

const requestTypes = ["GENERAL", "PROJECT", "BUDGET", "RESOURCE_ALLOCATION", "LEAVE", "RECRUITMENT", "TASK_REVIEW", "RELEASE", "PERMISSION_CHANGE"];

export function ApprovalsClient() {
  const resource = useResource<Approval[]>("/approvals");
  const user = useSessionUser();
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const canRequest = user?.permissions.includes("approvals:request") ?? false;
  const canDecide = user?.permissions.includes("approvals:decide") ?? false;

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      const requestType = String(form.get("requestType"));
      const relatedEntityType = String(form.get("relatedEntityType") || "").trim();
      const relatedEntityId = String(form.get("relatedEntityId") || "").trim();
      let requestData: Record<string, unknown> | undefined;
      if (requestType === "BUDGET") {
        requestData = { amount: Number(form.get("amount")), currency: String(form.get("currency")).toUpperCase() };
      }
      await apiPost("/approvals", {
        title: String(form.get("title")).trim(),
        description: String(form.get("description") || ""),
        requestType,
        ...(relatedEntityType ? { relatedEntityType } : {}),
        ...(relatedEntityId ? { relatedEntityId } : {}),
        ...(requestData ? { requestData } : {}),
      });
      setCreating(false);
      resource.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create approval request");
    } finally {
      setSaving(false);
    }
  }

  async function decide(row: Approval, status: "APPROVED" | "REJECTED") {
    const comment = status === "REJECTED" ? window.prompt("Add a reason for rejection (required):")?.trim() : undefined;
    if (status === "REJECTED" && !comment) return;
    setError("");
    try {
      await apiPatch(`/approvals/${encodeURIComponent(row.id)}/decision`, { status, ...(comment ? { comment } : {}) });
      resource.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record decision");
    }
  }

  const columns: Column<Approval>[] = [
    { label: "Request", render: (row) => <><span className="font-medium text-slate-800">{row.title}</span><span className="mt-1 block text-[10px] text-slate-400">{row.requestType.replaceAll("_", " ")} · {row.requester?.name ?? "Requester"}</span></> },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Required role", render: (row) => row.requiredRole.replaceAll("_", " ") },
    { label: "Created", render: (row) => formatDate(row.createdAt) },
    { label: "Decision", render: (row) => canDecide && row.status === "PENDING" && row.requestedBy !== user?.id && user?.roles.includes(row.requiredRole)
      ? <div className="flex gap-1"><Button onClick={() => void decide(row, "APPROVED")}>Approve</Button><Button variant="danger" onClick={() => void decide(row, "REJECTED")}>Reject</Button></div>
      : row.status === "PENDING" ? `Waiting for ${row.requiredRole.replaceAll("_", " ")}` : "—" },
  ];

  return <ModulePage title="Approvals" description="Submit decisions for projects, budgets, releases and other controlled changes." action={canRequest ? <Button onClick={() => { setError(""); setCreating(true); }}><Plus size={15} /> New request</Button> : undefined}>
    {error && <div className="mb-4"><Notice>{error}</Notice></div>}
    <section className="rounded-lg border border-[var(--line)] bg-white p-4">
      <RecordsTable rows={resource.data ?? []} columns={columns} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyText="There are no approval requests visible to your account." />
    </section>
    {creating && <Modal title="New approval request" onClose={() => setCreating(false)}>
      <Form onSubmit={(event) => void create(event)} className="grid gap-4 sm:grid-cols-2">
        <Field label="Request title" name="title" required minLength={3} className="sm:col-span-2" />
        <SelectField label="Request type" name="requestType" defaultValue="GENERAL">{requestTypes.map((item) => <option key={item}>{item}</option>)}</SelectField>
        <Field label="Related entity type" name="relatedEntityType" placeholder="Project, Task, User…" />
        <Field label="Related entity ID" name="relatedEntityId" placeholder="Optional except for certain requests" className="sm:col-span-2" />
        <Field label="Requested amount" name="amount" type="number" min="0.01" step="0.01" placeholder="Budget requests only" />
        <Field label="Currency" name="currency" defaultValue="USD" maxLength={3} />
        <TextArea label="Description" name="description" className="sm:col-span-2" />
        <div className="rounded-md bg-blue-50 p-3 text-[11px] leading-5 text-blue-800 sm:col-span-2">
          Budget requests require the related entity type “Project”, a project ID, amount and ISO currency. Decisions are restricted to the assigned role, and requesters cannot approve their own requests.
        </div>
        {error && <div className="sm:col-span-2"><Notice>{error}</Notice></div>}
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button><Button disabled={saving}>{saving ? "Submitting…" : "Submit request"}</Button></div>
      </Form>
    </Modal>}
  </ModulePage>;
}
