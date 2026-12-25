"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, Bot, BriefcaseBusiness, CheckCircle2, CircleAlert, Plus, Users, Wallet } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { Button, DataState, Field, Form, Modal, Notice, TextArea } from "@/components/primitives";
import { PageHeading, Panel, Status } from "@/components/ui";
import { apiPost } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { useSessionUser } from "@/components/workspace-kit";

type AiAgent = { name: string; title: string; description: string };
type AiAgentCatalog = { agents: AiAgent[] };

const agentPrompts: Record<string, string> = {
  executive_intelligence: "Give me a daily company report based on available authorized records.",
  admin_security: "Review recent audit activity for evidence-backed access or security risks.",
  hr_workforce: "Review workforce skill coverage for resource allocation.",
  project_planning: "Create a project plan for a new initiative; ask me for missing scope, deadline, and budget.",
  task_management: "Break down the authorized project scope into milestone-aligned tasks and identify dependencies.",
  team_coordination: "Review current team workload, task handoffs, and project delivery risks.",
  developer_assistant: "Help me review my assigned tasks, clarify next steps, and surface blockers.",
  qa_quality: "Suggest test coverage and evidence-based quality risks for my authorized project tasks.",
  financial_intelligence: "Review the authorized company budget and identify financial risks from available records.",
  analytics_intelligence: "Detect project delays and summarize overdue work from authorized records.",
};

type Overview = {
  projects: number | null;
  employees: number | null;
  completedTasks: number | null;
  openTasks: number | null;
  pendingApprovals: number;
  openBugs: number | null;
};
type Project = {
  id: string;
  code: string;
  name: string;
  status: string;
  dueDate?: string | null;
  _count?: { tasks: number; members: number };
};
type Task = {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate?: string | null;
  project?: { id: string; name: string; code: string };
  assignee?: { name: string } | null;
};

function countText(value: number | null | undefined) {
  return value === null || value === undefined ? "—" : value.toLocaleString();
}

function formatDate(value?: string | null) {
  if (!value) return "No due date";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function tone(status: string): "blue" | "green" | "amber" | "red" | "gray" {
  if (["ACTIVE", "COMPLETED", "QA_APPROVED", "APPROVED"].includes(status)) return "green";
  if (["ON_HOLD", "BLOCKED", "REVIEW", "PENDING"].includes(status)) return "amber";
  if (["CANCELLED", "FAILED", "REJECTED"].includes(status)) return "red";
  if (["PLANNING", "TODO", "ASSIGNED", "IN_PROGRESS"].includes(status)) return "blue";
  return "gray";
}

export default function Dashboard() {
  const user = useSessionUser();
  const overview = useResource<Overview>("/dashboard/overview");
  const canUseAi = user?.permissions.includes("ai:use") ?? false;
  const agents = useResource<AiAgentCatalog>("/ai/agents", canUseAi);
  const canReadProjects = user?.permissions.includes("projects:read") ?? false;
  const canReadTasks = user?.permissions.includes("tasks:read") ?? false;
  const canCreateProjects = user?.permissions.includes("projects:write") ?? false;
  const canReadPeople = user?.permissions.some((permission) => ["employees:read", "hr:read"].includes(permission)) ?? false;
  const canReadApprovals = user?.permissions.includes("approvals:read") ?? false;
  const canReadQa = user?.permissions.includes("qa:read") ?? false;
  const canReadFinance = user?.permissions.some((permission) => permission.startsWith("finance:")) ?? false;
  const projects = useResource<Project[]>("/projects", canReadProjects);
  const tasks = useResource<Task[]>("/tasks", canReadTasks);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [today, setToday] = useState("");
  useEffect(() => {
    setToday(new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" }));
  }, []);

  async function createProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await apiPost("/projects", {
        code: String(form.get("code")),
        name: String(form.get("name")),
        description: String(form.get("description") || ""),
        startDate: form.get("startDate") || undefined,
        dueDate: form.get("dueDate") || undefined,
      });
      setCreating(false);
      projects.reload();
      overview.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create project");
    } finally {
      setSaving(false);
    }
  }

  const statCards = [
    { label: "Active projects", value: overview.data?.projects, icon: BriefcaseBusiness, link: "/projects" },
    { label: "Team members", value: overview.data?.employees, icon: Users, link: "/people" },
    { label: "Open tasks", value: overview.data?.openTasks, icon: Activity, link: "/tasks" },
    { label: "Completed tasks", value: overview.data?.completedTasks, icon: CheckCircle2, link: "/tasks" },
  ].filter((stat) =>
    stat.label === "Active projects" ? canReadProjects
      : stat.label === "Team members" ? canReadPeople
        : canReadTasks,
  );

  return (
    <AppShell>
      <PageHeading
        eyebrow={today}
        title="Workspace overview"
        description="A live view of the projects, delivery and decisions visible to your account."
        action={canCreateProjects ? <Button onClick={() => { setError(""); setCreating(true); }}><Plus size={15} /> Create project</Button> : undefined}
      />
      {overview.error && <div className="mb-4"><Notice>{overview.error}</Notice></div>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {statCards.map((stat) => (
          <Link key={stat.label} href={stat.link} className="rounded-lg border border-[var(--line)] bg-white p-5 transition hover:border-blue-200 hover:shadow-sm">
            <div className="flex items-center justify-between"><span className="text-xs text-slate-500">{stat.label}</span><stat.icon size={17} className="text-slate-400" /></div>
            <strong className="mt-4 block text-[27px] font-semibold tracking-[-.05em] text-slate-900">{overview.loading ? "…" : countText(stat.value)}</strong>
          </Link>
        ))}
      </div>
      <div className="mt-5 grid gap-5 xl:grid-cols-[1.65fr_1fr]">
        {canReadProjects && <Panel title="Projects" sub="Projects available to your account" action={<Link href="/projects" className="text-xs font-medium text-blue-600">View all</Link>}>
          <DataState loading={projects.loading} error={projects.error} empty={!projects.loading && !projects.error && (projects.data?.length ?? 0) === 0} onRetry={projects.reload}>
            <div className="space-y-4">
              {(projects.data ?? []).slice(0, 5).map((project) => (
                <Link key={project.id} href="/projects" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-100 p-3 hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-slate-800">{project.name}</p>
                    <p className="mt-1 text-[10px] text-slate-400">{project.code} · {project._count?.tasks ?? 0} tasks · {project._count?.members ?? 0} members</p>
                  </div>
                  <div className="flex items-center gap-3"><Status tone={tone(project.status)}>{project.status.replaceAll("_", " ")}</Status><span className="text-[10px] text-slate-400">{formatDate(project.dueDate)}</span></div>
                </Link>
              ))}
            </div>
          </DataState>
        </Panel>}
        <Panel title="Needs attention" sub="Live items from your workspace">
          <div className="space-y-4">
            {canReadApprovals && <Link href="/approvals" className="flex items-center gap-3 rounded-md p-2 hover:bg-slate-50">
              <span className="rounded-md bg-amber-50 p-2 text-amber-600"><CircleAlert size={16} /></span>
              <span className="flex-1"><span className="block text-xs font-medium text-slate-800">Pending approvals</span><span className="mt-1 block text-[11px] text-slate-500">{overview.loading ? "Loading…" : countText(overview.data?.pendingApprovals)} requests awaiting review or action.</span></span>
            </Link>}
            <div className="h-px bg-slate-100" />
            {canReadQa && <Link href="/quality" className="flex items-center gap-3 rounded-md p-2 hover:bg-slate-50">
              <span className="rounded-md bg-rose-50 p-2 text-rose-600"><CircleAlert size={16} /></span>
              <span className="flex-1"><span className="block text-xs font-medium text-slate-800">Open bugs</span><span className="mt-1 block text-[11px] text-slate-500">{overview.loading ? "Loading…" : countText(overview.data?.openBugs)} open issues in your visible projects.</span></span>
            </Link>}
            <div className="h-px bg-slate-100" />
            {canReadFinance && <Link href="/finance" className="flex items-center gap-3 rounded-md p-2 hover:bg-slate-50">
              <span className="rounded-md bg-blue-50 p-2 text-blue-600"><Wallet size={16} /></span>
              <span className="flex-1"><span className="block text-xs font-medium text-slate-800">Finance workspace</span><span className="mt-1 block text-[11px] text-slate-500">Review budgets, expenses, invoices and payroll.</span></span>
            </Link>}
          </div>
        </Panel>
      </div>
      {canUseAi && <div className="mt-5">
        <Panel title="AI agents for your roles" sub="Choose a role-authorized agent to start its workflow." action={<Link href="/ai" className="text-xs font-medium text-blue-600">Open command center</Link>}>
          <DataState
            loading={agents.loading}
            error={agents.error}
            empty={!agents.loading && !agents.error && (agents.data?.agents.length ?? 0) === 0}
            onRetry={agents.reload}
          >
            <div className="grid gap-3 md:grid-cols-2">
              {(agents.data?.agents ?? []).map((agent) => {
                const prompt = agentPrompts[agent.name] ?? `Help me with this work: ${agent.description}`;
                const href = `/ai?agent=${encodeURIComponent(agent.name)}&prompt=${encodeURIComponent(prompt)}`;
                return <article key={agent.name} className="rounded-md border border-slate-100 p-3">
                  <div className="flex items-start gap-3">
                    <span className="rounded-md bg-blue-50 p-2 text-blue-600"><Bot size={16} /></span>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-slate-800">{agent.title}</p>
                      <p className="mt-1 text-[11px] leading-5 text-slate-500">{agent.description}</p>
                      <Link href={href} className="mt-2 inline-block text-[11px] font-medium text-blue-600 hover:text-blue-800">Start workflow →</Link>
                    </div>
                  </div>
                </article>;
              })}
            </div>
          </DataState>
        </Panel>
      </div>}
      {canReadTasks && <div className="mt-5">
        <Panel title="Tasks" sub="Recent work in projects visible to your account" action={<Link href="/tasks" className="text-xs font-medium text-blue-600">Open task board</Link>}>
          <DataState loading={tasks.loading} error={tasks.error} empty={!tasks.loading && !tasks.error && (tasks.data?.length ?? 0) === 0} onRetry={tasks.reload}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[620px] text-left">
                <thead><tr className="text-[10px] uppercase tracking-wide text-slate-400"><th className="px-2 pb-3 font-medium">Task</th><th className="px-2 pb-3 font-medium">Project</th><th className="px-2 pb-3 font-medium">Owner</th><th className="px-2 pb-3 font-medium">Status</th><th className="px-2 pb-3 font-medium">Due</th></tr></thead>
                <tbody>{(tasks.data ?? []).slice(0, 7).map((task) => (
                  <tr key={task.id} className="border-t border-slate-100">
                    <td className="px-2 py-3 text-xs font-medium text-slate-700">
                      <Link href={`/tasks?taskId=${encodeURIComponent(task.id)}`} className="hover:text-blue-700">
                        {task.title}
                      </Link>
                    </td>
                    <td className="px-2 py-3 text-[11px] text-slate-500">{task.project?.name ?? "—"}</td>
                    <td className="px-2 py-3 text-[11px] text-slate-500">{task.assignee?.name ?? "Unassigned"}</td>
                    <td className="px-2 py-3"><Status tone={tone(task.status)}>{task.status.replaceAll("_", " ")}</Status></td>
                    <td className="px-2 py-3 text-[11px] text-slate-500">{formatDate(task.dueDate)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </DataState>
        </Panel>
      </div>}
      {creating && (
        <Modal title="Create project" onClose={() => setCreating(false)}>
          <Form onSubmit={(event) => void createProject(event)} className="grid gap-4 sm:grid-cols-2">
            <Field label="Project name" name="name" required minLength={2} placeholder="New product initiative" />
            <Field label="Project code" name="code" required minLength={2} placeholder="PRJ-001" />
            <Field label="Start date" name="startDate" type="date" />
            <Field label="Due date" name="dueDate" type="date" />
            <TextArea label="Description" name="description" className="sm:col-span-2" />
            {error && <div className="sm:col-span-2"><Notice>{error}</Notice></div>}
            <div className="flex justify-end gap-2 sm:col-span-2">
              <Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button>
              <Button disabled={saving}>{saving ? "Creating…" : "Create project"}</Button>
            </div>
          </Form>
        </Modal>
      )}
    </AppShell>
  );
}
