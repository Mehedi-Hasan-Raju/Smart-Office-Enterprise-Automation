"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { apiDelete, apiPatch, apiPost, apiPut } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { Button, Field, Form, Modal, Notice, SelectField, TextArea } from "./primitives";
import { ModulePage, RecordsTable, StatusPill, Tabs, useSessionUser } from "./workspace-kit";
import type { Column } from "./workspace-kit";

type Department = { id: string; name: string; companyId?: string | null; company?: { name: string } | null; _count?: { users: number; employees: number } };
type Company = { id: string; name: string; currency: string; _count?: { departments: number } };
type AdminUser = { id: string; name: string; email: string; status: string; createdAt: string; department?: { name: string } | null; roles: { role: { id: string; name: string } }[] };
type Permission = { id: string; key: string };
type Role = { id: string; name: string; permissions: { permission: Permission }[]; _count?: { users: number } };
type AgentTool = { name: string; permissionKey: string; inputSchema: unknown; isActive: boolean };
type Agent = { id: string; name: string; description?: string | null; systemPrompt: string; isActive: boolean; tools: AgentTool[] };

const settingsTabs = [{ id: "departments", label: "Departments" }, { id: "companies", label: "Companies" }, { id: "users", label: "Users & roles" }, { id: "roles", label: "Permissions" }, { id: "agents", label: "Agents" }];

export function SettingsClient() {
  const [active, setActive] = useState("departments");
  const [creating, setCreating] = useState(false);
  const [editingRole, setEditingRole] = useState<Role | null>(null);
  const [editingAgent, setEditingAgent] = useState<Agent | null>(null);
  const [editingDepartment, setEditingDepartment] = useState<Department | null>(null);
  const [editingCompany, setEditingCompany] = useState<Company | null>(null);
  const [assigningUser, setAssigningUser] = useState<AdminUser | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const user = useSessionUser();
  const departments = useResource<Department[]>("/admin/departments", active === "departments");
  const companies = useResource<Company[]>("/admin/companies", active === "companies");
  const users = useResource<AdminUser[]>("/admin/users", active === "users");
  const roles = useResource<Role[]>("/admin/roles", active === "roles" || !!editingRole || !!assigningUser);
  const permissions = useResource<Permission[]>("/admin/permissions", active === "roles" || !!editingRole);
  const agents = useResource<Agent[]>("/admin/agents", active === "agents" || !!editingAgent);
  const canCompany = user?.permissions.includes("company:manage") ?? false;
  const canDepartments = user?.permissions.includes("departments:write") ?? false;
  const canAgents = user?.permissions.includes("agents:manage") ?? false;
  const visibleTabs = useMemo(() => settingsTabs.filter((tab) =>
    tab.id === "departments" ? user?.permissions.includes("departments:read") || canDepartments
      : tab.id === "agents" ? canAgents
        : canCompany,
  ), [canCompany, canAgents, canDepartments, user]);
  useEffect(() => {
    if (user && !visibleTabs.some((tab) => tab.id === active)) setActive(visibleTabs[0]?.id ?? "departments");
  }, [active, user, visibleTabs]);
  const resource = active === "departments" ? departments : active === "companies" ? companies : active === "users" ? users : active === "roles" ? roles : agents;
  const canCreate = active === "departments" ? canDepartments : active === "companies" ? canCompany : active === "users" || active === "roles" ? false : canAgents;
  const createLabel = active === "departments" ? "New department" : active === "companies" ? "New company" : active === "agents" ? "New agent" : "";

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      if (active === "departments") {
        await apiPost("/admin/departments", { name: String(form.get("name")).trim(), companyId: String(form.get("companyId") || "") || undefined });
        departments.reload();
      } else if (active === "companies") {
        await apiPost("/admin/companies", { name: String(form.get("name")).trim(), currency: String(form.get("currency")).toUpperCase() });
        companies.reload();
      } else {
        await apiPost("/admin/agents", { name: String(form.get("name")).trim(), description: String(form.get("description") || ""), systemPrompt: String(form.get("systemPrompt")) });
        agents.reload();
      }
      setCreating(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create record");
    } finally {
      setSaving(false);
    }
  }

  async function changeUserStatus(row: AdminUser, status: string) {
    try {
      await apiPatch(`/admin/users/${encodeURIComponent(row.id)}/status`, { status });
      users.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update user status");
    }
  }

  async function updateAgent(row: Agent, isActive: boolean) {
    try {
      await apiPatch(`/admin/agents/${encodeURIComponent(row.id)}`, { isActive });
      agents.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update agent");
    }
  }

  async function saveDepartment(id: string, event: React.FormEvent<HTMLFormElement>) {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setSaving(true);
      setError("");
      try {
        await apiPut(`/admin/departments/${encodeURIComponent(id)}`, {
          name: String(form.get("name")).trim(),
          companyId: String(form.get("companyId") || "") || null,
        });
        departments.reload();
        setEditingDepartment(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not update department");
      } finally {
        setSaving(false);
      }
    }

  async function saveCompany(id: string, event: React.FormEvent<HTMLFormElement>) {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setSaving(true);
      setError("");
      try {
        await apiPut(`/admin/companies/${encodeURIComponent(id)}`, {
          name: String(form.get("name")).trim(),
          currency: String(form.get("currency")).toUpperCase(),
        });
        companies.reload();
        setEditingCompany(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not update company");
      } finally {
        setSaving(false);
      }
    }

  async function assignRole(userId: string, event: React.FormEvent<HTMLFormElement>) {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setSaving(true);
      setError("");
      try {
        const roleId = String(form.get("roleId"));
        await apiPost(`/admin/users/${encodeURIComponent(userId)}/roles/${encodeURIComponent(roleId)}`, {
          approvalId: String(form.get("approvalId")).trim(),
        });
        users.reload();
        setAssigningUser(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not assign role");
      } finally {
        setSaving(false);
    }
  }

  const departmentColumns: Column<Department>[] = [
    { label: "Department", render: (row) => row.name },
    { label: "Company", render: (row) => row.company?.name ?? "—" },
    { label: "Users", render: (row) => row._count?.users ?? 0 },
    { label: "Employees", render: (row) => row._count?.employees ?? 0 },
    { label: "Manage", render: (row) => canDepartments ? <Button variant="secondary" onClick={() => setEditingDepartment(row)}>Edit</Button> : "—" },
  ];
  const companyColumns: Column<Company>[] = [
    { label: "Company", render: (row) => <span className="font-medium text-slate-800">{row.name}</span> },
    { label: "Currency", render: (row) => row.currency },
    { label: "Departments", render: (row) => row._count?.departments ?? 0 },
    { label: "Manage", render: (row) => canCompany ? <Button variant="secondary" onClick={() => setEditingCompany(row)}>Edit</Button> : "—" },
  ];
  const userColumns: Column<AdminUser>[] = [
    { label: "User", render: (row) => <><span className="font-medium text-slate-800">{row.name}</span><span className="mt-1 block text-[10px] text-slate-400">{row.email}</span></> },
    { label: "Department", render: (row) => row.department?.name ?? "—" },
    { label: "Roles", render: (row) => row.roles.map((item) => item.role.name).join(", ") || "—" },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Manage", render: (row) => canCompany && row.id !== user?.id ? <div className="flex flex-col gap-1"><select aria-label={`Change status for ${row.name}`} value={row.status} onChange={(event) => void changeUserStatus(row, event.target.value)} className="h-8 rounded border border-[var(--line)] px-2 text-[10px]">{["ACTIVE", "INACTIVE", "SUSPENDED"].map((item) => <option key={item}>{item}</option>)}</select><Button variant="secondary" onClick={() => setAssigningUser(row)}>Assign role</Button></div> : "—" },
  ];
  const roleColumns: Column<Role>[] = [
    { label: "Role", render: (row) => <span className="font-medium text-slate-800">{row.name}</span> },
    { label: "Permissions", render: (row) => row.permissions.length },
    { label: "Users", render: (row) => row._count?.users ?? 0 },
    { label: "Manage", render: (row) => canCompany ? <Button variant="secondary" onClick={() => setEditingRole(row)}>Review permissions</Button> : "—" },
  ];
  const agentColumns: Column<Agent>[] = [
    { label: "Agent", render: (row) => <><span className="font-medium text-slate-800">{row.name}</span><span className="mt-1 block text-[10px] text-slate-400">{row.description ?? "No description"} · {row.tools.length} tools</span></> },
    { label: "Status", render: (row) => <StatusPill status={row.isActive ? "ACTIVE" : "INACTIVE"} /> },
    { label: "Manage", render: (row) => canAgents ? <div className="flex gap-1"><Button variant="secondary" onClick={() => setEditingAgent(row)}>Configure</Button><Button variant="secondary" onClick={() => void updateAgent(row, !row.isActive)}>{row.isActive ? "Disable" : "Enable"}</Button></div> : "—" },
  ];

  return <ModulePage title="Settings" description="Manage organizational records, user access and agent configuration." action={canCreate ? <Button onClick={() => { setError(""); setCreating(true); }}><Plus size={15} />{createLabel}</Button> : undefined}>
    {visibleTabs.length > 0 ? <Tabs values={visibleTabs} active={active} onChange={(next) => { setActive(next); setError(""); }} /> : <Notice>You do not have permission to access administrative settings.</Notice>}
    {error && <div className="mb-4"><Notice>{error}</Notice></div>}
    <section className="rounded-lg border border-[var(--line)] bg-white p-4">
      {active === "departments" && <RecordsTable rows={departments.data ?? []} columns={departmentColumns} loading={departments.loading} error={departments.error} onRetry={departments.reload} emptyText="No departments are configured." />}
      {active === "companies" && <RecordsTable rows={companies.data ?? []} columns={companyColumns} loading={companies.loading} error={companies.error} onRetry={companies.reload} emptyText="No companies are available." />}
      {active === "users" && <RecordsTable rows={users.data ?? []} columns={userColumns} loading={users.loading} error={users.error} onRetry={users.reload} emptyText="No users are available." />}
      {active === "roles" && <RecordsTable rows={roles.data ?? []} columns={roleColumns} loading={roles.loading} error={roles.error} onRetry={roles.reload} emptyText="No roles are available." />}
      {active === "agents" && <RecordsTable rows={agents.data ?? []} columns={agentColumns} loading={agents.loading} error={agents.error} onRetry={agents.reload} emptyText="No agents are configured." />}
    </section>
    {creating && <Modal title={createLabel} onClose={() => setCreating(false)}>
      <Form onSubmit={(event) => void create(event)} className="grid gap-4 sm:grid-cols-2">
        <Field label={active === "departments" ? "Department name" : active === "companies" ? "Company name" : "Agent name"} name="name" required minLength={2} className={active === "agents" ? "sm:col-span-2" : ""} />
        {active === "departments" && <Field label="Company ID (optional)" name="companyId" />}
        {active === "companies" && <Field label="Default currency" name="currency" defaultValue="USD" minLength={3} maxLength={3} required />}
        {active === "agents" && <>
          <TextArea label="Description" name="description" className="sm:col-span-2" />
          <TextArea label="System prompt" name="systemPrompt" required minLength={1} className="sm:col-span-2 min-h-40" />
        </>}
        {error && <div className="sm:col-span-2"><Notice>{error}</Notice></div>}
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button><Button disabled={saving}>{saving ? "Saving…" : "Create"}</Button></div>
      </Form>
    </Modal>}
    {editingRole && <RolePermissionsModal role={editingRole} permissions={permissions.data ?? []} onClose={() => setEditingRole(null)} onUpdated={() => { roles.reload(); setEditingRole(null); }} />}
    {editingAgent && <AgentModal agent={editingAgent} onClose={() => setEditingAgent(null)} onUpdated={() => { agents.reload(); setEditingAgent(null); }} />}
    {editingDepartment && <Modal title={`Edit department · ${editingDepartment.name}`} onClose={() => setEditingDepartment(null)}><Form onSubmit={(event) => void saveDepartment(editingDepartment.id, event)} className="space-y-4"><Field label="Department name" name="name" required minLength={2} defaultValue={editingDepartment.name} /><Field label="Company ID" name="companyId" defaultValue={editingDepartment.companyId ?? ""} />{error && <Notice>{error}</Notice>}<div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setEditingDepartment(null)}>Cancel</Button><Button disabled={saving}>{saving ? "Saving…" : "Save department"}</Button></div></Form></Modal>}
    {editingCompany && <Modal title={`Edit company · ${editingCompany.name}`} onClose={() => setEditingCompany(null)}><Form onSubmit={(event) => void saveCompany(editingCompany.id, event)} className="space-y-4"><Field label="Company name" name="name" required minLength={2} defaultValue={editingCompany.name} /><Field label="Default currency" name="currency" required minLength={3} maxLength={3} defaultValue={editingCompany.currency} />{error && <Notice>{error}</Notice>}<div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setEditingCompany(null)}>Cancel</Button><Button disabled={saving}>{saving ? "Saving…" : "Save company"}</Button></div></Form></Modal>}
    {assigningUser && <Modal title={`Assign role · ${assigningUser.name}`} onClose={() => setAssigningUser(null)}><Form onSubmit={(event) => void assignRole(assigningUser.id, event)} className="space-y-4"><SelectField label="Role" name="roleId" required defaultValue=""><option value="" disabled>Select role</option>{(roles.data ?? []).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</SelectField><Field label="Approved permission-change request ID" name="approvalId" required /><Notice tone="info">Role assignment requires a distinct approved permission-change request linked to this user. The request title must include the role name.</Notice>{error && <Notice>{error}</Notice>}<div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setAssigningUser(null)}>Cancel</Button><Button disabled={saving}>{saving ? "Assigning…" : "Assign role"}</Button></div></Form></Modal>}
  </ModulePage>;
}

function RolePermissionsModal({ role, permissions, onClose, onUpdated }: { role: Role; permissions: Permission[]; onClose: () => void; onUpdated: () => void }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await apiPut(`/admin/roles/${encodeURIComponent(role.id)}/permissions`, {
        permissionIds: form.getAll("permissionIds").map(String),
        approvalId: String(form.get("approvalId")).trim(),
      });
      onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update role permissions");
    } finally {
      setSaving(false);
    }
  }
  const current = new Set(role.permissions.map((item) => item.permission.id));
  return <Modal title={`Permissions · ${role.name}`} onClose={onClose}>
    <Form onSubmit={(event) => void submit(event)} className="space-y-4">
      <Notice tone="info">Changes require a distinct approved PERMISSION_CHANGE request linked to this role. The request ID cannot be the current user's own request.</Notice>
      <Field label="Approved request ID" name="approvalId" required />
      <div className="max-h-[50vh] space-y-1 overflow-y-auto rounded border border-[var(--line)] p-3">
        {permissions.map((permission) => <label key={permission.id} className="flex items-center gap-2 rounded px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-50"><input type="checkbox" name="permissionIds" value={permission.id} defaultChecked={current.has(permission.id)} />{permission.key}</label>)}
      </div>
      {error && <Notice>{error}</Notice>}
      <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={saving}>{saving ? "Saving…" : "Replace permissions"}</Button></div>
    </Form>
  </Modal>;
}

function AgentModal({ agent, onClose, onUpdated }: { agent: Agent; onClose: () => void; onUpdated: () => void }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function update(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await apiPatch(`/admin/agents/${encodeURIComponent(agent.id)}`, {
        description: String(form.get("description") || ""),
        systemPrompt: String(form.get("systemPrompt")),
      });
      onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update agent");
    } finally {
      setSaving(false);
    }
  }
  async function saveTool(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      const inputSchema = JSON.parse(String(form.get("inputSchema") || "{}")) as Record<string, unknown>;
      if (Array.isArray(inputSchema) || typeof inputSchema !== "object" || inputSchema === null) throw new Error("Tool input schema must be a JSON object.");
      await apiPut(`/admin/agents/${encodeURIComponent(agent.id)}/tools/${encodeURIComponent(String(form.get("name")))}`, {
        permissionKey: String(form.get("permissionKey")).trim(),
        inputSchema,
        isActive: true,
      });
      onUpdated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not configure tool");
    } finally {
      setSaving(false);
    }
  }
  return <Modal title={`Configure agent · ${agent.name}`} onClose={onClose}>
    {error && <div className="mb-3"><Notice>{error}</Notice></div>}
    <div className="space-y-5">
      <Form onSubmit={(event) => void update(event)} className="space-y-3">
        <Field label="Description" name="description" defaultValue={agent.description ?? ""} />
        <TextArea label="System prompt" name="systemPrompt" defaultValue={agent.systemPrompt} required className="min-h-36" />
        <Button disabled={saving}>Save agent</Button>
      </Form>
      <section className="border-t border-[var(--line)] pt-4">
        <h3 className="mb-2 text-xs font-semibold text-slate-800">Tools</h3>
        <div className="mb-3 space-y-2">{agent.tools.map((tool) => <div key={tool.name} className="flex items-center justify-between rounded bg-slate-50 p-2 text-[11px]"><span>{tool.name} · {tool.permissionKey} · {tool.isActive ? "active" : "inactive"}</span><Button variant="danger" onClick={() => void apiDelete(`/admin/agents/${encodeURIComponent(agent.id)}/tools/${encodeURIComponent(tool.name)}`).then(onUpdated).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not delete tool"))}>Remove</Button></div>)}</div>
        <Form onSubmit={(event) => void saveTool(event)} className="grid gap-3 sm:grid-cols-2">
          <Field label="Tool name" name="name" required minLength={1} />
          <Field label="Registered permission key" name="permissionKey" required minLength={3} />
          <TextArea label="Input schema (JSON object)" name="inputSchema" defaultValue="{}" className="sm:col-span-2" />
          <div className="flex justify-end sm:col-span-2"><Button disabled={saving}>Save tool</Button></div>
        </Form>
      </section>
      <div className="flex justify-end"><Button variant="secondary" onClick={onClose}>Close</Button></div>
    </div>
  </Modal>;
}

