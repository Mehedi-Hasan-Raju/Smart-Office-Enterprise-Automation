"use client";

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { apiPatch, apiPost } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { Button, DataState, Field, Form, Modal, Notice, TextArea } from "./primitives";
import { Column, formatDate, ModulePage, RecordsTable, StatusPill, useSessionUser } from "./workspace-kit";
import type { Project } from "./types";

export function ProjectsClient() {
  const resource = useResource<Project[]>("/projects");
  const user = useSessionUser();
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Project | null>(null);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const canCreate = user?.permissions.includes("projects:write") ?? false;
  const rows = useMemo(() => (resource.data ?? []).filter((row) =>
    `${row.name} ${row.code} ${row.status}`.toLowerCase().includes(query.toLowerCase()),
  ), [resource.data, query]);

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await apiPost("/projects", {
        code: String(form.get("code")).trim(),
        name: String(form.get("name")).trim(),
        description: String(form.get("description") || ""),
        startDate: form.get("startDate") || undefined,
        dueDate: form.get("dueDate") || undefined,
      });
      setCreating(false);
      resource.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create project");
    } finally {
      setSaving(false);
    }
  }

  const columns: Column<Project>[] = [
    { label: "Project", render: (row) => <button onClick={() => setSelected(row)} className="text-left font-medium text-slate-800 hover:text-blue-700">{row.name}<span className="mt-1 block text-[10px] font-normal text-slate-400">{row.code}</span></button> },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Due date", render: (row) => formatDate(row.dueDate) },
    { label: "Tasks", render: (row) => row._count?.tasks ?? "—" },
    { label: "Team", render: (row) => row._count?.members ?? "—" },
  ];

  return (
    <ModulePage title="Projects" description="Plan, track and deliver projects visible to your account." action={canCreate ? <Button onClick={() => { setError(""); setCreating(true); }}><Plus size={15} /> New project</Button> : undefined}>
      <section className="rounded-lg border border-[var(--line)] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] p-4">
          <p className="text-xs text-slate-500">{resource.data?.length ?? 0} projects</p>
          <div className="flex items-center gap-2">
            <input aria-label="Search projects" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search projects…" className="h-9 w-48 rounded-md border border-[var(--line)] px-3 text-xs outline-none focus:border-blue-400" />
            <Button variant="secondary" onClick={resource.reload}>Refresh</Button>
          </div>
        </div>
        <div className="p-4"><RecordsTable rows={rows} columns={columns} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyText="No matching projects. Create the first project to get started." /></div>
      </section>
      {creating && <Modal title="Create project" onClose={() => setCreating(false)}>
        <Form onSubmit={(event) => void create(event)} className="grid gap-4 sm:grid-cols-2">
          <Field label="Project name" name="name" required minLength={2} placeholder="New product initiative" />
          <Field label="Project code" name="code" required minLength={2} placeholder="PRJ-001" />
          <Field label="Start date" name="startDate" type="date" />
          <Field label="Due date" name="dueDate" type="date" />
          <TextArea label="Description" name="description" className="sm:col-span-2" />
          {error && <div className="sm:col-span-2"><Notice>{error}</Notice></div>}
          <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button><Button disabled={saving}>{saving ? "Creating…" : "Create project"}</Button></div>
        </Form>
      </Modal>}
      {selected && <ProjectDetails project={selected} onClose={() => setSelected(null)} onUpdated={resource.reload} />}
    </ModulePage>
  );
}

function ProjectDetails({ project, onClose, onUpdated }: { project: Project; onClose: () => void; onUpdated: () => void }) {
  const resource = useResource<Project>(`/projects/${encodeURIComponent(project.id)}`);
  const user = useSessionUser();
  const [status, setStatus] = useState(project.status);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const row = resource.data ?? project;
  const canEdit = user?.permissions.includes("projects:write") ?? false;

  async function update(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await apiPatch(`/projects/${encodeURIComponent(project.id)}`, {
        name: String(form.get("name")).trim(),
        description: String(form.get("description") || ""),
        status,
        dueDate: form.get("dueDate") || null,
      });
      onUpdated();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update project");
    } finally {
      setSaving(false);
    }
  }

  return <Modal title={`${row.code} · ${row.name}`} onClose={onClose}>
    <DataState loading={resource.loading} error={resource.error} onRetry={resource.reload}>
      <Form onSubmit={(event) => void update(event)} className="grid gap-4 sm:grid-cols-2">
        <Field label="Project name" name="name" defaultValue={row.name} required minLength={2} disabled={!canEdit} />
        <label className="block"><span className="mb-1.5 block text-[11px] font-medium text-slate-600">Status</span>
          <select value={status} onChange={(event) => setStatus(event.target.value)} disabled={!canEdit} className="h-10 w-full rounded-md border border-[var(--line)] bg-white px-3 text-xs disabled:bg-slate-50">
            {["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"].map((item) => <option key={item}>{item}</option>)}
          </select>
        </label>
        <Field label="Due date" name="dueDate" type="date" defaultValue={row.dueDate?.slice(0, 10) ?? ""} disabled={!canEdit} />
        <TextArea label="Description" name="description" defaultValue={row.description ?? ""} className="sm:col-span-2" disabled={!canEdit} />
        <div className="sm:col-span-2 rounded-md bg-blue-50 p-3 text-[11px] leading-5 text-blue-800">
          Status changes can require a related approved project or release request. Create and track requests in Approvals before activating or completing a project.
        </div>
        {error && <div className="sm:col-span-2"><Notice>{error}</Notice></div>}
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="secondary" onClick={onClose}>Close</Button>{canEdit && <Button disabled={saving}>{saving ? "Saving…" : "Save changes"}</Button>}</div>
      </Form>
    </DataState>
  </Modal>;
}
