"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { apiPatch, apiPost } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { Button, DataState, Field, Form, Modal, Notice, SelectField, TextArea } from "./primitives";
import { ModulePage, RecordsTable, StatusPill, Tabs, useSessionUser } from "./workspace-kit";
import type { Column } from "./workspace-kit";
import type { Project } from "./types";

type TestCase = { id: string; projectId: string; title: string; status: string; steps: string[]; expectedResult: string; preconditions?: string | null; project?: { name: string; code: string } };
type Result = { id: string; testCaseId: string; status: string; notes?: string | null; testCase?: { title: string } };
type TestRun = { id: string; name: string; projectId: string; status: string; createdAt: string; project?: { name: string; code: string }; results?: Result[] };
type Bug = { id: string; title: string; description?: string | null; status: string; severity: string; project?: { name: string; code: string } };

const qaTabs = [{ id: "cases", label: "Test cases" }, { id: "runs", label: "Test runs" }, { id: "bugs", label: "Bugs" }];

export function QualityClient() {
  const [active, setActive] = useState("cases");
  const [creating, setCreating] = useState(false);
  const [selectedRun, setSelectedRun] = useState<TestRun | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const user = useSessionUser();
  const cases = useResource<TestCase[]>("/qa/test-cases", active === "cases");
  const runs = useResource<TestRun[]>("/qa/test-runs", active === "runs");
  const bugs = useResource<Bug[]>("/qa/bugs", active === "bugs");
  const projects = useResource<Project[]>("/projects", creating);
  const canWrite = user?.permissions.includes("qa:write") ?? false;
  const bugTransitions: Record<string, { status: string; roles: string[] }[]> = {
    OPEN: [{ status: "TRIAGED", roles: ["CEO", "ADMIN", "QA_ENGINEER", "PROJECT_MANAGER", "TEAM_LEAD"] }],
    TRIAGED: [{ status: "IN_PROGRESS", roles: ["CEO", "ADMIN", "DEVELOPER", "TEAM_LEAD"] }],
    IN_PROGRESS: [{ status: "FIXED", roles: ["CEO", "ADMIN", "DEVELOPER"] }],
    FIXED: [{ status: "VERIFIED", roles: ["CEO", "ADMIN", "QA_ENGINEER"] }],
    VERIFIED: [{ status: "CLOSED", roles: ["CEO", "ADMIN", "QA_ENGINEER", "PROJECT_MANAGER"] }],
  };
  const resource = active === "cases" ? cases : active === "runs" ? runs : bugs;
  const label = active === "cases" ? "New test case" : active === "runs" ? "Start test run" : "Report bug";

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      if (active === "cases") {
        await apiPost("/qa/test-cases", {
          projectId: String(form.get("projectId")),
          title: String(form.get("title")).trim(),
          preconditions: String(form.get("preconditions") || ""),
          steps: String(form.get("steps")).split("\n").map((step) => step.trim()).filter(Boolean),
          expectedResult: String(form.get("expectedResult")).trim(),
        });
      } else if (active === "runs") {
        await apiPost("/qa/test-runs", { projectId: String(form.get("projectId")), name: String(form.get("name")).trim() });
      } else {
        await apiPost("/qa/bugs", {
          projectId: String(form.get("projectId")),
          title: String(form.get("title")).trim(),
          description: String(form.get("description") || ""),
          severity: String(form.get("severity")),
        });
      }
      setCreating(false);
      resource.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save QA record");
    } finally {
      setSaving(false);
    }
  }

  async function archiveCase(row: TestCase) {
    try {
      await apiPatch(`/qa/test-cases/${encodeURIComponent(row.id)}`, { status: row.status === "ARCHIVED" ? "ACTIVE" : "ARCHIVED" });
      cases.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update test case");
    }
  }

  async function updateBug(row: Bug, status: string) {
    try {
      await apiPatch(`/qa/bugs/${encodeURIComponent(row.id)}`, { status });
      bugs.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not update bug");
    }
  }

  async function completeRun(row: TestRun) {
    try {
      await apiPost(`/qa/test-runs/${encodeURIComponent(row.id)}/complete`);
      runs.reload();
      setSelectedRun(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not complete test run");
    }
  }

  const caseColumns: Column<TestCase>[] = [
    { label: "Test case", render: (row) => <><span className="font-medium text-slate-800">{row.title}</span><span className="mt-1 block text-[10px] text-slate-400">{row.project?.code ?? ""} · {row.steps.length} steps</span></> },
    { label: "Expected result", render: (row) => row.expectedResult },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Manage", render: (row) => canWrite ? <Button variant="secondary" onClick={() => void archiveCase(row)}>{row.status === "ARCHIVED" ? "Restore" : "Archive"}</Button> : "—" },
  ];
  const runColumns: Column<TestRun>[] = [
    { label: "Run", render: (row) => <button onClick={() => setSelectedRun(row)} className="text-left font-medium text-slate-800 hover:text-blue-700">{row.name}<span className="mt-1 block text-[10px] font-normal text-slate-400">{row.project?.name ?? row.projectId}</span></button> },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Results", render: (row) => row.results?.length ?? 0 },
    { label: "Started", render: (row) => row.createdAt ? new Date(row.createdAt).toLocaleDateString() : "—" },
    { label: "Action", render: (row) => canWrite && row.status === "RUNNING" ? <Button variant="secondary" onClick={() => void completeRun(row)}>Complete run</Button> : "—" },
  ];
  const bugColumns: Column<Bug>[] = [
    { label: "Bug", render: (row) => <><span className="font-medium text-slate-800">{row.title}</span><span className="mt-1 block text-[10px] text-slate-400">{row.project?.code ?? ""}</span></> },
    { label: "Severity", render: (row) => <StatusPill status={row.severity} /> },
    { label: "Status", render: (row) => <StatusPill status={row.status} /> },
    { label: "Update", render: (row) => {
      const next = (bugTransitions[row.status] ?? []).find((transition) => transition.roles.some((role) => user?.roles.includes(role)));
      return canWrite && next ? <Button variant="secondary" onClick={() => void updateBug(row, next.status)}>{next.status.replaceAll("_", " ")}</Button> : "—";
    } },
  ];

  return <ModulePage title="Quality assurance" description="Test planning, execution and defect tracking for your projects." action={canWrite ? <Button onClick={() => { setError(""); setCreating(true); }}><Plus size={15} />{label}</Button> : undefined}>
    <Tabs values={qaTabs} active={active} onChange={(next) => { setActive(next); setError(""); }} />
    {error && <div className="mb-4"><Notice>{error}</Notice></div>}
    <section className="rounded-lg border border-[var(--line)] bg-white p-4">
      {active === "cases" && <RecordsTable rows={cases.data ?? []} columns={caseColumns} loading={cases.loading} error={cases.error} onRetry={cases.reload} emptyText="No test cases have been added." />}
      {active === "runs" && <RecordsTable rows={runs.data ?? []} columns={runColumns} loading={runs.loading} error={runs.error} onRetry={runs.reload} emptyText="No test runs have been started." />}
      {active === "bugs" && <RecordsTable rows={bugs.data ?? []} columns={bugColumns} loading={bugs.loading} error={bugs.error} onRetry={bugs.reload} emptyText="No bugs are recorded." />}
    </section>
    {creating && <Modal title={label} onClose={() => setCreating(false)}>
      <Form onSubmit={(event) => void create(event)} className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Project" name="projectId" required defaultValue=""><option value="" disabled>Select project</option>{(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}</SelectField>
        {active === "cases" && <>
          <Field label="Test case title" name="title" required minLength={2} />
          <TextArea label="Preconditions" name="preconditions" className="sm:col-span-2" />
          <TextArea label="Steps (one step per line)" name="steps" required className="sm:col-span-2" />
          <TextArea label="Expected result" name="expectedResult" required className="sm:col-span-2" />
        </>}
        {active === "runs" && <Field label="Run name" name="name" required minLength={2} />}
        {active === "bugs" && <>
          <Field label="Bug title" name="title" required minLength={2} />
          <SelectField label="Severity" name="severity" defaultValue="MEDIUM">{["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((item) => <option key={item}>{item}</option>)}</SelectField>
          <TextArea label="Description" name="description" className="sm:col-span-2" />
        </>}
        {error && <div className="sm:col-span-2"><Notice>{error}</Notice></div>}
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button><Button disabled={saving || projects.loading}>{saving ? "Saving…" : "Save"}</Button></div>
      </Form>
    </Modal>}
    {selectedRun && <TestRunDetails run={selectedRun} onClose={() => setSelectedRun(null)} onUpdated={runs.reload} />}
  </ModulePage>;
}

function TestRunDetails({ run, onClose, onUpdated }: { run: TestRun; onClose: () => void; onUpdated: () => void }) {
  const cases = useResource<TestCase[]>(`/qa/test-cases?projectId=${encodeURIComponent(run.projectId)}`);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function addResult(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await apiPost(`/qa/test-runs/${encodeURIComponent(run.id)}/results`, {
        testCaseId: String(form.get("testCaseId")),
        status: String(form.get("status")),
        notes: String(form.get("notes") || ""),
        ...(form.get("status") === "FAIL" ? { bugTitle: String(form.get("bugTitle") || ""), severity: String(form.get("severity")) } : {}),
      });
      onUpdated();
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record test result");
    } finally {
      setSaving(false);
    }
  }

  return <Modal title={run.name} onClose={onClose}>
    {error && <div className="mb-3"><Notice>{error}</Notice></div>}
    <p className="mb-4 text-xs text-slate-500">Run status: <StatusPill status={run.status} /></p>
    <h3 className="mb-2 text-xs font-semibold text-slate-800">Results</h3>
    {(run.results?.length ?? 0) === 0 ? <p className="py-4 text-xs text-slate-400">No results have been recorded.</p> : <div className="space-y-2">{(run.results ?? []).map((result) => <div key={result.id} className="flex justify-between rounded bg-slate-50 p-2 text-xs"><span>{result.testCase?.title ?? result.testCaseId}</span><StatusPill status={result.status} /></div>)}</div>}
    {run.status === "RUNNING" && <Form onSubmit={(event) => void addResult(event)} className="mt-5 grid gap-3 sm:grid-cols-2">
      <SelectField label="Test case" name="testCaseId" required defaultValue=""><option value="" disabled>{cases.loading ? "Loading test cases…" : "Select test case"}</option>{(cases.data ?? []).filter((testCase) => testCase.status === "ACTIVE").map((testCase) => <option key={testCase.id} value={testCase.id}>{testCase.title}</option>)}</SelectField>
      <SelectField label="Result" name="status" defaultValue="PASS">{["PASS", "FAIL", "BLOCKED", "SKIPPED"].map((item) => <option key={item}>{item}</option>)}</SelectField>
      <Field label="Bug title (required for failure)" name="bugTitle" />
      <SelectField label="Bug severity" name="severity" defaultValue="MEDIUM">{["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((item) => <option key={item}>{item}</option>)}</SelectField>
      <TextArea label="Notes" name="notes" className="sm:col-span-2" />
      {cases.error && <p className="text-[10px] text-rose-700 sm:col-span-2">{cases.error}</p>}
      <div className="flex justify-end sm:col-span-2"><Button disabled={saving || cases.loading || (cases.data?.length ?? 0) === 0}>{saving ? "Saving…" : "Record result"}</Button></div>
    </Form>}
  </Modal>;
}
