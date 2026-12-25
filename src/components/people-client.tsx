"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { apiPatch, apiPost, apiPut } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { Button, DataState, Field, Form, Modal, Notice, SelectField, TextArea } from "./primitives";
import { formatDate, ModulePage, RecordsTable, StatusPill, Tabs, useSessionUser } from "./workspace-kit";
import type { Column } from "./workspace-kit";
import type { Employee } from "./types";

type Attendance = { id: string; workDate: string; status: string; checkIn?: string | null; checkOut?: string | null; employee?: { employeeCode: string; user?: { name: string } } };
type Leave = { id: string; startDate: string; endDate: string; reason: string; status: string; employee?: { user?: { name: string } } };
type Recruitment = { id: string; title: string; openings: number; status: string; department?: { name: string } | null; description?: string | null };
type Skill = { id: string; name: string; _count?: { employees: number } };

const tabs = [
  { id: "employees", label: "Directory" },
  { id: "attendance", label: "Attendance" },
  { id: "leaves", label: "Leave" },
  { id: "recruitment", label: "Recruitment" },
  { id: "skills", label: "Skills" },
];

export function PeopleClient() {
  const [active, setActive] = useState("employees");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const user = useSessionUser();
  const employees = useResource<Employee[]>("/employees", active === "employees" || active === "attendance" || active === "leaves" || active === "skills");
  const attendance = useResource<Attendance[]>("/hr/attendance", active === "attendance");
  const leaves = useResource<Leave[]>("/hr/leaves", active === "leaves");
  const recruitment = useResource<Recruitment[]>("/hr/recruitment", active === "recruitment");
  const skills = useResource<Skill[]>("/hr/skills", active === "skills");

  const canWriteEmployees = user?.permissions.includes("employees:write") ?? false;
  const canHrWrite = user?.permissions.includes("hr:write") ?? false;
  const canAttendance = user?.permissions.includes("hr:attendance:write") ?? false;
  const canLeave = user?.permissions.includes("hr:leave:request") ?? false;
  const canDecideLeave = user?.permissions.includes("hr:leave:decide") ?? false;
  const visibleTabs = useMemo(() => tabs.filter((tab) => {
    if (tab.id === "employees") return user?.permissions.includes("employees:read");
    if (tab.id === "attendance") return user?.permissions.some((permission) => ["hr:read", "hr:attendance:write"].includes(permission));
    if (tab.id === "leaves") return user?.permissions.some((permission) => ["hr:read", "hr:leave:request", "hr:leave:decide"].includes(permission));
    if (tab.id === "recruitment") return user?.permissions.some((permission) => ["hr:read", "hr:write"].includes(permission));
    return user?.permissions.includes("hr:read");
  }), [user]);
  useEffect(() => {
    if (user && !visibleTabs.some((tab) => tab.id === active)) setActive(visibleTabs[0]?.id ?? "employees");
  }, [active, user, visibleTabs]);
  const resource = active === "employees" ? employees : active === "attendance" ? attendance : active === "leaves" ? leaves : active === "recruitment" ? recruitment : skills;
  const createLabel = active === "employees" ? "Add employee" : active === "leaves" ? "Request leave" : active === "recruitment" ? "Add opening" : active === "attendance" ? "Record attendance" : "Update skills";
  const canCreate = active === "employees" ? canWriteEmployees : active === "leaves" ? canLeave : active === "recruitment" ? canHrWrite : active === "attendance" ? canAttendance : canHrWrite;

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      if (active === "employees") {
        await apiPost("/employees", {
          name: String(form.get("name")).trim(),
          email: String(form.get("email")).trim(),
          password: String(form.get("password")),
          employeeCode: String(form.get("employeeCode")).trim(),
          jobTitle: String(form.get("jobTitle") || ""),
          role: String(form.get("role")),
        });
      } else if (active === "attendance") {
        const employeeId = String(form.get("employeeId") || "").trim();
        await apiPost("/hr/attendance", {
          ...(employeeId ? { employeeId } : {}),
          workDate: String(form.get("workDate")),
          status: String(form.get("status")),
          note: String(form.get("note") || ""),
        });
      } else if (active === "leaves") {
        await apiPost("/hr/leaves", {
          startDate: String(form.get("startDate")),
          endDate: String(form.get("endDate")),
          reason: String(form.get("reason")).trim(),
        });
      } else if (active === "recruitment") {
        await apiPost("/hr/recruitment", {
          title: String(form.get("title")).trim(),
          openings: Number(form.get("openings")),
          description: String(form.get("description") || ""),
        });
      } else {
        await apiPut(`/hr/employees/${encodeURIComponent(String(form.get("employeeId")))}/skills`, {
          skills: String(form.get("skills") || "").split(",").map((skill) => skill.trim()).filter(Boolean),
        });
      }
      setCreating(false);
      resource.reload();
      if (active === "skills") employees.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this record");
    } finally {
      setSaving(false);
    }
  }

  async function decideLeave(id: string, status: "APPROVED" | "REJECTED") {
    const reviewNote = status === "REJECTED" ? window.prompt("Reason for rejection (required):")?.trim() : undefined;
    if (status === "REJECTED" && !reviewNote) return;
    try {
      await apiPatch(`/hr/leaves/${encodeURIComponent(id)}/decision`, { status, ...(reviewNote ? { reviewNote } : {}) });
      leaves.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not decide leave request");
    }
  }

  async function updateRecruitment(row: Recruitment, status: string) {
    try {
      await apiPatch(`/hr/recruitment/${encodeURIComponent(row.id)}`, { status });
      recruitment.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update opening");
    }
  }

  async function updateEmployee(row: Employee, employmentStatus: string) {
    try {
      await apiPatch(`/employees/${encodeURIComponent(row.id)}`, { employmentStatus });
      employees.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update employee status");
    }
  }

  const employeeColumns: Column<Employee>[] = [
    { label: "Employee", render: (row) => <><span className="font-medium text-slate-800">{row.user?.name ?? "—"}</span><span className="mt-1 block text-[10px] text-slate-400">{row.user?.email ?? ""}</span></> },
    { label: "Employee ID", render: (row) => row.employeeCode },
    { label: "Role", render: (row) => row.jobTitle ?? "—" },
    { label: "Department", render: (row) => row.department?.name ?? "—" },
    { label: "Status", render: (row) => canWriteEmployees
      ? <select aria-label={`Update status for ${row.user?.name ?? row.employeeCode}`} value={row.employmentStatus ?? "ACTIVE"} onChange={(event) => void updateEmployee(row, event.target.value)} className="h-8 rounded border border-[var(--line)] px-2 text-[10px]">{["ACTIVE", "ON_LEAVE", "RESIGNED"].map((item) => <option key={item}>{item}</option>)}</select>
      : <StatusPill status={row.employmentStatus ?? "ACTIVE"} /> },
  ];
  const attendanceColumns: Column<Attendance>[] = [
    { label: "Employee", render: (row) => row.employee?.user?.name ?? row.employee?.employeeCode ?? "—" },
    { label: "Date", render: (row) => formatDate(row.workDate) },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Check in", render: (row) => row.checkIn ? new Date(row.checkIn).toLocaleTimeString() : "—" },
    { label: "Check out", render: (row) => row.checkOut ? new Date(row.checkOut).toLocaleTimeString() : "—" },
  ];
  const leaveColumns: Column<Leave>[] = [
    { label: "Employee", render: (row) => row.employee?.user?.name ?? "My leave" },
    { label: "Dates", render: (row) => `${formatDate(row.startDate)} – ${formatDate(row.endDate)}` },
    { label: "Reason", render: (row) => row.reason },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Review", render: (row) => canDecideLeave && row.status === "PENDING" ? <div className="flex gap-1"><Button onClick={() => void decideLeave(row.id, "APPROVED")}>Approve</Button><Button variant="danger" onClick={() => void decideLeave(row.id, "REJECTED")}>Reject</Button></div> : "—" },
  ];
  const recruitmentColumns: Column<Recruitment>[] = [
    { label: "Opening", render: (row) => <><span className="font-medium text-slate-800">{row.title}</span><span className="mt-1 block text-[10px] text-slate-400">{row.department?.name ?? "No department"}</span></> },
    { label: "Openings", render: (row) => row.openings },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Manage", render: (row) => canHrWrite && row.status !== "CLOSED" ? <select aria-label={`Update ${row.title}`} defaultValue={row.status} onChange={(event) => void updateRecruitment(row, event.target.value)} className="h-8 rounded border border-[var(--line)] px-2 text-[10px]"><option>OPEN</option><option>ON_HOLD</option><option>CLOSED</option></select> : "—" },
  ];
  const skillColumns: Column<Skill>[] = [
    { label: "Skill", render: (row) => row.name },
    { label: "Employees", render: (row) => row._count?.employees ?? "—" },
  ];

  return <ModulePage title="People & HR" description="Employee directory, time, leave, hiring and team capabilities." action={canCreate ? <Button onClick={() => { setError(""); setCreating(true); }}><Plus size={15} />{createLabel}</Button> : undefined}>
    {visibleTabs.length > 0 ? <Tabs values={visibleTabs} active={active} onChange={(next) => { setActive(next); setError(""); }} /> : <Notice>You do not have permission to access people or HR records.</Notice>}
    {error && <div className="mb-4"><Notice>{error}</Notice></div>}
    <section className="rounded-lg border border-[var(--line)] bg-white p-4">
      {active === "employees" && <RecordsTable rows={(employees.data ?? [])} columns={employeeColumns} loading={employees.loading} error={employees.error} onRetry={employees.reload} emptyText="No employee profiles are available to this account." />}
      {active === "attendance" && <div className="space-y-4">
        {canAttendance && <div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={() => void apiPost("/hr/attendance", { workDate: new Date().toISOString(), action: "CHECK_IN" }).then(() => attendance.reload()).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Check-in failed"))}>Check in today</Button><Button variant="secondary" onClick={() => void apiPost("/hr/attendance", { workDate: new Date().toISOString(), action: "CHECK_OUT" }).then(() => attendance.reload()).catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Check-out failed"))}>Check out today</Button></div>}
        <RecordsTable rows={attendance.data ?? []} columns={attendanceColumns} loading={attendance.loading} error={attendance.error} onRetry={attendance.reload} />
      </div>}
      {active === "leaves" && <RecordsTable rows={leaves.data ?? []} columns={leaveColumns} loading={leaves.loading} error={leaves.error} onRetry={leaves.reload} />}
      {active === "recruitment" && <RecordsTable rows={recruitment.data ?? []} columns={recruitmentColumns} loading={recruitment.loading} error={recruitment.error} onRetry={recruitment.reload} />}
      {active === "skills" && <RecordsTable rows={skills.data ?? []} columns={skillColumns} loading={skills.loading} error={skills.error} onRetry={skills.reload} />}
    </section>
    {creating && <Modal title={createLabel} onClose={() => setCreating(false)}>
      <Form onSubmit={(event) => void submit(event)} className="grid gap-4 sm:grid-cols-2">
        {active === "employees" && <>
          <Field label="Full name" name="name" required minLength={2} />
          <Field label="Work email" name="email" type="email" required />
          <Field label="Temporary password" name="password" type="password" minLength={8} required />
          <Field label="Employee code" name="employeeCode" required minLength={2} />
          <Field label="Job title" name="jobTitle" />
          <SelectField label="Role" name="role" defaultValue="DEVELOPER">{["DEVELOPER", "QA_ENGINEER", "TEAM_LEAD", "PROJECT_MANAGER", "HR_MANAGER", "FINANCE_MANAGER", "ADMIN"].map((item) => <option key={item}>{item}</option>)}</SelectField>
        </>}
        {active === "attendance" && <>
          <Field label="Employee ID (HR only)" name="employeeId" placeholder="Optional for self" />
          <Field label="Work date" name="workDate" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
          <SelectField label="Attendance status" name="status" defaultValue="PRESENT">{["PRESENT", "ABSENT", "LATE", "HALF_DAY"].map((item) => <option key={item}>{item}</option>)}</SelectField>
          <Field label="Note" name="note" />
        </>}
        {active === "leaves" && <>
          <Field label="Start date" name="startDate" type="date" required />
          <Field label="End date" name="endDate" type="date" required />
          <TextArea label="Reason" name="reason" required minLength={5} className="sm:col-span-2" />
        </>}
        {active === "recruitment" && <>
          <Field label="Position title" name="title" required minLength={2} />
          <Field label="Number of openings" name="openings" type="number" min={1} max={500} required defaultValue={1} />
          <TextArea label="Description" name="description" className="sm:col-span-2" />
        </>}
        {active === "skills" && <>
          <SelectField label="Employee" name="employeeId" required defaultValue=""><option value="" disabled>Select employee</option>{(employees.data ?? []).map((employee) => <option key={employee.id} value={employee.id}>{employee.user?.name ?? employee.employeeCode}</option>)}</SelectField>
          <Field label="Skills (comma separated)" name="skills" placeholder="TypeScript, PostgreSQL, QA" />
        </>}
        {error && <div className="sm:col-span-2"><Notice>{error}</Notice></div>}
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button><Button disabled={saving}>{saving ? "Saving…" : "Save"}</Button></div>
      </Form>
    </Modal>}
  </ModulePage>;
}
