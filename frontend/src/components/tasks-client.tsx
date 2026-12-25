"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { apiDelete, apiPatch, apiPost } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { Button, DataState, Field, Form, Modal, Notice, SelectField, TextArea } from "./primitives";
import { Column, formatDate, ModulePage, RecordsTable, StatusPill, useSessionUser } from "./workspace-kit";
import type { Employee, Project, Task } from "./types";

type Comment = { id: string; body: string; createdAt: string; author?: { name: string } };
type Dependency = { dependsOnId: string; dependsOnTask: { id: string; title: string; status: string } };

const transitions: Record<string, string[]> = {
  TODO: ["ASSIGNED", "CANCELLED"],
  ASSIGNED: ["TODO", "IN_PROGRESS", "CANCELLED"],
  IN_PROGRESS: ["BLOCKED", "REVIEW", "REJECTED", "BUG_REPORTED", "REOPENED", "CANCELLED"],
  BLOCKED: ["IN_PROGRESS", "CANCELLED"],
  REVIEW: ["IN_PROGRESS", "QA_PENDING", "CANCELLED"],
  REJECTED: ["REVIEW", "CANCELLED"],
  QA_PENDING: ["REVIEW", "CANCELLED"],
  QA_TESTING: ["QA_PENDING", "CANCELLED"],
  BUG_REPORTED: ["QA_TESTING", "CANCELLED"],
  REOPENED: ["BUG_REPORTED", "CANCELLED"],
  QA_APPROVED: ["QA_TESTING", "COMPLETED", "CANCELLED"],
  COMPLETED: [],
  CANCELLED: [],
};

function permittedTransition(next: string, task: Task, userId: string | undefined, roles: string[]) {
  const isManager = roles.some((role) => ["CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD"].includes(role));
  if (next === "ASSIGNED") return isManager;
  if (next === "IN_PROGRESS" && task.status === "REVIEW") {
    return (roles.includes("DEVELOPER") && task.assigneeId === userId) ||
      roles.some((role) => ["TEAM_LEAD", "PROJECT_MANAGER", "ADMIN"].includes(role));
  }
  if (["IN_PROGRESS", "BLOCKED", "REVIEW", "REOPENED"].includes(next)) {
    return roles.includes("DEVELOPER") && task.assigneeId === userId;
  }
  if (["REJECTED", "QA_PENDING"].includes(next)) return roles.some((role) => ["TEAM_LEAD", "PROJECT_MANAGER", "ADMIN"].includes(role));
  if (["QA_TESTING", "BUG_REPORTED", "QA_APPROVED"].includes(next)) return roles.includes("QA_ENGINEER");
  if (["COMPLETED", "CANCELLED"].includes(next)) return roles.some((role) => ["CEO", "ADMIN", "PROJECT_MANAGER"].includes(role));
  return false;
}

export function TasksClient() {
  const resource = useResource<Task[]>("/tasks");
  const projects = useResource<Project[]>("/projects");
  const employees = useResource<Employee[]>("/employees");
  const user = useSessionUser();
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Task | null>(null);
  const requestedTaskId = useRef<string | null>(null);
  const [query, setQuery] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const canCreate = user?.permissions.includes("tasks:create") ?? false;
  const rows = useMemo(() => (resource.data ?? []).filter((task) =>
    (!projectFilter || task.projectId === projectFilter) &&
    `${task.title} ${task.project?.name ?? ""} ${task.status} ${task.priority}`.toLowerCase().includes(query.toLowerCase()),
  ), [resource.data, projectFilter, query]);

  useEffect(() => {
    if (resource.loading) return;
    const taskId = new URLSearchParams(window.location.search).get("taskId");
    if (!taskId || taskId === requestedTaskId.current) return;
    const task = resource.data?.find((item) => item.id === taskId);
    if (task) {
      requestedTaskId.current = taskId;
      setSelected(task);
    }
  }, [resource.data, resource.loading]);

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      const assigneeId = String(form.get("assigneeId") ?? "").trim();
      await apiPost("/tasks", {
        title: String(form.get("title")).trim(),
        projectId: String(form.get("projectId")),
        description: String(form.get("description") || ""),
        priority: String(form.get("priority")),
        dueDate: form.get("dueDate") || undefined,
        ...(assigneeId ? { assigneeId } : {}),
      });
      setCreating(false);
      resource.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create task");
    } finally {
      setSaving(false);
    }
  }

  const columns: Column<Task>[] = [
    { label: "Task", render: (task) => <button onClick={() => setSelected(task)} className="text-left font-medium text-slate-800 hover:text-blue-700">{task.title}<span className="mt-1 block text-[10px] font-normal text-slate-400">{task.project?.code ?? "Project"}</span></button> },
    { label: "Project", render: (task) => task.project?.name ?? "—" },
    { label: "Status", render: (task) => <StatusPill status={task.status} /> },
    { label: "Priority", render: (task) => task.priority },
    { label: "Assignee", render: (task) => task.assignee?.name ?? "Unassigned" },
    { label: "Due", render: (task) => formatDate(task.dueDate) },
  ];

  return (
    <ModulePage title="Tasks" description="Keep work visible, prioritized and moving through review and QA." action={canCreate ? <Button onClick={() => { setError(""); setCreating(true); }}><Plus size={15} /> New task</Button> : undefined}>
      <section className="rounded-lg border border-[var(--line)] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] p-4">
          <div className="flex flex-wrap gap-2">
            <input aria-label="Search tasks" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search tasks…" className="h-9 w-48 rounded-md border border-[var(--line)] px-3 text-xs outline-none focus:border-blue-400" />
            <select aria-label="Filter by project" value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)} className="h-9 min-w-44 rounded-md border border-[var(--line)] px-3 text-xs">
              <option value="">All visible projects</option>
              {(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </div>
          <Button variant="secondary" onClick={() => { resource.reload(); projects.reload(); }}>Refresh</Button>
        </div>
        <div className="p-4"><RecordsTable rows={rows} columns={columns} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyText="No matching tasks." /></div>
      </section>
      {creating && <Modal title="Create task" onClose={() => setCreating(false)}>
        <Form onSubmit={(event) => void create(event)} className="grid gap-4 sm:grid-cols-2">
          <Field label="Task title" name="title" required minLength={2} placeholder="Implement password reset" className="sm:col-span-2" />
          <SelectField label="Project" name="projectId" required defaultValue=""><option value="" disabled>Select a project</option>{(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}</SelectField>
          <SelectField label="Priority" name="priority" defaultValue="MEDIUM">{["LOW", "MEDIUM", "HIGH", "URGENT"].map((item) => <option key={item}>{item}</option>)}</SelectField>
          <Field label="Due date" name="dueDate" type="date" />
          {!employees.error && employees.data
            ? <SelectField label="Assignee (optional)" name="assigneeId" defaultValue=""><option value="">Unassigned</option>{employees.data.filter((employee) => employee.user?.id).map((employee) => <option key={employee.id} value={employee.user!.id}>{employee.user!.name} · {employee.jobTitle ?? employee.employeeCode}</option>)}</SelectField>
            : <Field label="Assignee user ID (optional)" name="assigneeId" placeholder="User ID" />}
          <TextArea label="Description" name="description" className="sm:col-span-2" />
          {error && <div className="sm:col-span-2"><Notice>{error}</Notice></div>}
          <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button><Button disabled={saving || projects.loading || (projects.data?.length ?? 0) === 0}>{saving ? "Creating…" : "Create task"}</Button></div>
        </Form>
      </Modal>}
      {selected && <TaskDetails task={selected} allTasks={resource.data ?? []} onClose={() => setSelected(null)} onUpdated={resource.reload} />}
    </ModulePage>
  );
}

function TaskDetails({ task, allTasks, onClose, onUpdated }: { task: Task; allTasks: Task[]; onClose: () => void; onUpdated: () => void }) {
  const user = useSessionUser();
  const comments = useResource<Comment[]>(`/tasks/${encodeURIComponent(task.id)}/comments`);
  const dependencies = useResource<Dependency[]>(`/tasks/${encodeURIComponent(task.id)}/dependencies`);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const canEdit = user?.permissions.includes("tasks:update") ?? false;
  const canTransition = user?.permissions.includes("tasks:transition") ?? false;
  const canDelete = user?.permissions.includes("tasks:delete") ?? false;
  const roles = user?.roles ?? [];
  const canEditRestrictedFields = canEdit && !roles.includes("DEVELOPER");
  const nextStates = (transitions[task.status] ?? []).filter((next) => permittedTransition(next, task, user?.id, roles));
  const dependencyOptions = allTasks.filter((row) => row.projectId === task.projectId && row.id !== task.id && !(dependencies.data ?? []).some((dep) => dep.dependsOnId === row.id));

  async function submitUpdate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await apiPatch(`/tasks/${encodeURIComponent(task.id)}`, {
        description: String(form.get("description") || ""),
        dueDate: form.get("dueDate") || null,
        ...(!roles.includes("DEVELOPER") ? {
          title: String(form.get("title")).trim(),
          priority: String(form.get("priority")),
        } : {}),
      });
      onUpdated();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update task");
    } finally {
      setSaving(false);
    }
  }

  async function transition(status: string) {
    setSaving(true);
    setError("");
    try {
      await apiPost(`/tasks/${encodeURIComponent(task.id)}/transitions`, { status });
      onUpdated();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not change task status");
    } finally {
      setSaving(false);
    }
  }

  async function addComment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setSaving(true);
    setError("");
    try {
      await apiPost(`/tasks/${encodeURIComponent(task.id)}/comments`, { body: String(form.get("body")).trim() });
      formElement.reset();
      comments.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add comment");
    } finally {
      setSaving(false);
    }
  }

  async function addDependency(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await apiPost(`/tasks/${encodeURIComponent(task.id)}/dependencies`, { dependsOnId: String(form.get("dependsOnId")) });
      dependencies.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not add dependency");
    } finally {
      setSaving(false);
    }
  }

  async function removeDependency(dependsOnId: string) {
    setSaving(true);
    setError("");
    try {
      await apiDelete(`/tasks/${encodeURIComponent(task.id)}/dependencies/${encodeURIComponent(dependsOnId)}`);
      dependencies.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not remove dependency");
    } finally {
      setSaving(false);
    }
  }

  async function removeTask() {
    if (!window.confirm("Delete this task? This is only allowed before the task has started.")) return;
    setSaving(true);
    setError("");
    try {
      await apiDelete(`/tasks/${encodeURIComponent(task.id)}`);
      onUpdated();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete task");
    } finally {
      setSaving(false);
    }
  }

  return <Modal title={task.title} onClose={onClose}>
    {error && <Notice>{error}</Notice>}
    <div className="grid gap-5 lg:grid-cols-[1.1fr_.9fr]">
      <div className="space-y-4">
        <Form onSubmit={(event) => void submitUpdate(event)} className="space-y-3">
          <Field label="Title" name="title" defaultValue={task.title} required disabled={!canEditRestrictedFields} />
          <SelectField label="Priority" name="priority" defaultValue={task.priority} disabled={!canEditRestrictedFields}>{["LOW", "MEDIUM", "HIGH", "URGENT"].map((item) => <option key={item}>{item}</option>)}</SelectField>
          <Field label="Due date" name="dueDate" type="date" defaultValue={task.dueDate?.slice(0, 10) ?? ""} disabled={!canEdit} />
          <TextArea label="Description" name="description" defaultValue={task.description ?? ""} disabled={!canEdit} />
          {canEdit && <Button disabled={saving}>{saving ? "Saving…" : "Save task"}</Button>}
        </Form>
        {canTransition && nextStates.length > 0 && <div className="rounded-md border border-[var(--line)] p-3">
          <p className="mb-2 text-[11px] font-semibold text-slate-700">Move task forward</p>
          <div className="flex flex-wrap gap-2">{nextStates.map((status) => <Button key={status} variant="secondary" disabled={saving} onClick={() => void transition(status)}>{task.status === "REVIEW" && status === "QA_PENDING" ? "Send to QA" : task.status === "REVIEW" && status === "IN_PROGRESS" ? "Reject · Return to In Progress" : status.replaceAll("_", " ")}</Button>)}</div>
          {nextStates.includes("COMPLETED") && <p className="mt-2 text-[10px] leading-5 text-slate-500">Completion requires an approved release request for this task.</p>}
        </div>}
        {canDelete && ["TODO", "ASSIGNED"].includes(task.status) && <Button variant="danger" disabled={saving} onClick={() => void removeTask()}>Delete task</Button>}
      </div>
      <div className="space-y-5">
        <section>
          <h3 className="mb-2 text-xs font-semibold text-slate-800">Prerequisites</h3>
          <DataState loading={dependencies.loading} error={dependencies.error} onRetry={dependencies.reload}>
            <div className="space-y-2">{(dependencies.data ?? []).map((dependency) => <div key={dependency.dependsOnId} className="flex items-center justify-between gap-2 rounded bg-slate-50 p-2 text-[11px]"><span>{dependency.dependsOnTask.title} <span className="text-slate-400">· {dependency.dependsOnTask.status}</span></span><Button variant="ghost" onClick={() => void removeDependency(dependency.dependsOnId)}>Remove</Button></div>)}</div>
          </DataState>
          {user?.permissions.includes("tasks:assign") && dependencyOptions.length > 0 && <Form onSubmit={(event) => void addDependency(event)} className="mt-2 flex gap-2">
            <select name="dependsOnId" className="h-9 min-w-0 flex-1 rounded-md border border-[var(--line)] px-2 text-[11px]">{dependencyOptions.map((option) => <option key={option.id} value={option.id}>{option.title}</option>)}</select>
            <Button disabled={saving}>Add</Button>
          </Form>}
        </section>
        <section>
          <h3 className="mb-2 text-xs font-semibold text-slate-800">Discussion</h3>
          <DataState loading={comments.loading} error={comments.error} onRetry={comments.reload}>
            <div className="max-h-44 space-y-2 overflow-auto">{(comments.data ?? []).map((comment) => <article key={comment.id} className="rounded bg-slate-50 p-2"><p className="text-[11px] text-slate-700">{comment.body}</p><p className="mt-1 text-[10px] text-slate-400">{comment.author?.name ?? "Workspace user"} · {formatDate(comment.createdAt)}</p></article>)}</div>
          </DataState>
          {canEdit && <Form onSubmit={(event) => void addComment(event)} className="mt-2 space-y-2"><TextArea label="Add a comment" name="body" required minLength={1} maxLength={5000} className="min-h-16" /><Button disabled={saving}>Post comment</Button></Form>}
        </section>
      </div>
    </div>
  </Modal>;
}
