"use client";

import { useResource } from "@/lib/use-resource";
import { apiPost, getAccessToken } from "@/lib/api";
import { io } from "socket.io-client";
import { useEffect, useRef, useState } from "react";
import { Button, DataState, Form, Notice, SelectField, TextArea } from "./primitives";
import { formatDate, ModulePage, StatusPill, useSessionUser } from "./workspace-kit";

type AuditEntry = { id: string; action: string; entityType: string; entityId: string; actorId: string; createdAt: string; metadata?: unknown };

export function ActivityClient() {
  const resource = useResource<AuditEntry[]>("/admin/audit?take=100");
  return <ModulePage title="Activity log" description="Review a traceable record of company and workflow changes.">
    <section className="rounded-lg border border-[var(--line)] bg-white p-4">
      <DataState loading={resource.loading} error={resource.error} onRetry={resource.reload}>
        {!resource.data?.length ? <p className="py-8 text-center text-xs text-slate-400">No audit entries are available.</p> : <div className="space-y-1">
          {resource.data.map((entry) => <article key={entry.id} className="grid gap-2 border-b border-slate-100 px-2 py-3 last:border-0 sm:grid-cols-[1fr_auto]">
            <div><p className="text-xs font-medium text-slate-800">{entry.action.replaceAll("_", " ")}</p><p className="mt-1 text-[10px] text-slate-500">{entry.entityType} · {entry.entityId}</p><p className="mt-1 text-[10px] text-slate-400">Actor {entry.actorId}</p>{entry.metadata !== undefined && entry.metadata !== null && <pre className="mt-2 overflow-auto text-[10px] text-slate-400">{JSON.stringify(entry.metadata) ?? ""}</pre>}</div>
            <div className="flex items-start gap-2"><StatusPill status={entry.entityType} /><time className="text-[10px] text-slate-400">{formatDate(entry.createdAt)}</time></div>
          </article>)}
        </div>}
      </DataState>
    </section>
  </ModulePage>;
}

type AiWorkflow = {
  id: string;
  status: string;
  currentStep?: string | null;
  updatedAt: string;
  errorMessage?: string | null;
  createdAt: string;
  workflow: { name: string };
  state?: {
    delivery?: {
      phase?: string;
      total_tasks?: number;
      completed_tasks?: number;
      cancelled_tasks?: number;
      next_action?: string | null;
    };
  } | null;
  steps: Array<{ id: string; stepKey: string; status: string }>;
  agentRuns: Array<{ id: string; agentName: string; status: string; errorMessage?: string | null }>;
};

type AiResponse = {
  status: string;
  run_id: string;
  workflow: string;
  agent: string;
  role: string;
  output: Record<string, unknown>;
  requires_approval: boolean;
};

type AiAgent = { name: string; title: string; description: string };

function approvalResumeKey(run: AiWorkflow): string | null {
  const isApprovalStep = run.currentStep?.startsWith("waiting_") || run.currentStep?.startsWith("requesting_");
  if (
    run.workflow.name !== "project_creation_to_approval"
    || run.status !== "RUNNING"
    || !isApprovalStep
  ) {
    return null;
  }
  return `${run.id}:${run.currentStep}:${run.updatedAt}`;
}

export function AiClient() {
  const [message, setMessage] = useState("");
  const [selectedAgent, setSelectedAgent] = useState("");
  const [result, setResult] = useState<AiResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionRunId, setActionRunId] = useState("");
  const autoResumedApprovals = useRef(new Set<string>());
  const user = useSessionUser();
  const agents = useResource<{ agents: AiAgent[] }>("/ai/agents", Boolean(user?.permissions.includes("ai:use")));
  const workflows = useResource<AiWorkflow[]>("/ai/workflows", Boolean(user));

  useEffect(() => {
    const searchParams = new URLSearchParams(window.location.search);
    const requestedPrompt = searchParams.get("prompt") ?? "";
    if (requestedPrompt) setMessage(requestedPrompt);
  }, []);

  useEffect(() => {
    const requestedAgent = new URLSearchParams(window.location.search).get("agent") ?? "";
    if (requestedAgent && agents.data?.agents.some((agent) => agent.name === requestedAgent)) {
      setSelectedAgent(requestedAgent);
    }
  }, [agents.data]);

  useEffect(() => {
    const token = getAccessToken();
    if (!user || !token) return;
    const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000/api/v1";
    const socketUrl = apiUrl.replace(/\/api\/v1\/?$/, "");
    const socket = io(socketUrl, { auth: { token } });
    socket.on("business:event", (event: { type?: string; entityType?: string }) => {
      if (
        event.entityType === "WorkflowRun" ||
        event.type?.startsWith("workflow:") ||
        event.type?.startsWith("agent:") ||
        event.type?.startsWith("WORKFLOW_")
      ) {
        workflows.reload();
      }
    });
    return () => { socket.disconnect(); };
  }, [user, workflows.reload]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || message.trim().length < 2) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const body = await apiPost<AiResponse>("/ai/command", {
        message: message.trim(),
        ...(selectedAgent ? { agentName: selectedAgent } : {}),
      }, {
        "Idempotency-Key": crypto.randomUUID(),
      });
      setResult(body);
      workflows.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reach the AI engine");
    } finally {
      setBusy(false);
    }
  }

  async function controlWorkflow(run: AiWorkflow, action: "resume" | "retry" | "cancel") {
    setActionRunId(run.id);
    setError("");
    try {
      const response = await apiPost<AiResponse>(`/ai/workflows/${encodeURIComponent(run.id)}/${action}`, {});
      setResult(response);
      workflows.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Could not ${action} workflow`);
      workflows.reload();
    } finally {
      setActionRunId("");
    }
  }

  useEffect(() => {
    if (!user || actionRunId) return;
    const approvedRun = workflows.data?.find((run) => {
      const resumeKey = approvalResumeKey(run);
      return resumeKey !== null && !autoResumedApprovals.current.has(resumeKey);
    });
    if (!approvedRun) return;
    const resumeKey = approvalResumeKey(approvedRun);
    if (!resumeKey) return;
    autoResumedApprovals.current.add(resumeKey);
    void controlWorkflow(approvedRun, "resume");
  }, [actionRunId, user, workflows.data]);

  return <ModulePage eyebrow="Intelligence" title="AI command center" description="Choose a role-authorized agent for analysis or a gated business workflow.">
    <div className="mx-auto max-w-4xl space-y-5">
      <section className="rounded-lg border border-[var(--line)] bg-white p-5">
        <p className="mb-3 text-[11px] text-slate-500">Acting account: <strong className="text-slate-700">{user?.name ?? "Loading…"}</strong> · {user?.roles.join(", ")}</p>
        <Form onSubmit={(event) => void submit(event)} className="space-y-3">
          <SelectField label="AI agent" value={selectedAgent} onChange={(event) => setSelectedAgent(event.target.value)}>
            <option value="">Automatic role and request matching</option>
            {(agents.data?.agents ?? []).map((agent) => <option key={agent.name} value={agent.name}>{agent.title}</option>)}
          </SelectField>
          {agents.error && <Notice>{agents.error}</Notice>}
          <TextArea label="What would you like help with?" value={message} onChange={(event) => setMessage(event.target.value)} minLength={2} required placeholder="Create a project proposal, analyze a delivery risk, or ask about authorized operations…" className="min-h-36" />
          {error && <Notice>{error}</Notice>}
          <div className="flex justify-end"><Button disabled={busy || message.trim().length < 2}>{busy ? "Working…" : "Run AI workflow"}</Button></div>
        </Form>
      </section>
      {result && <section className="rounded-lg border border-[var(--line)] bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><h2 className="text-sm font-semibold text-slate-800">Workflow result</h2><p className="mt-1 text-xs text-slate-500">{result.agent} · {result.role} · {result.status.replaceAll("_", " ")}</p></div>
          {result.requires_approval && <StatusPill status="WAITING_APPROVAL" />}
        </div>
        {result.requires_approval && <p className="mt-3 text-xs leading-5 text-amber-700">
          {result.output.delivery
            ? "A release approval is pending. After an authorized decision, the workflow resumes automatically while its owner is signed in."
            : "This proposal is saved as a draft and waits at each role-specific approval gate. After approval, the workflow resumes automatically while its owner is signed in."}
        </p>}
        <pre className="mt-4 max-h-80 overflow-auto rounded bg-slate-50 p-3 text-[10px] text-slate-600">{JSON.stringify(result.output, null, 2)}</pre>
      </section>}
      <section className="rounded-lg border border-[var(--line)] bg-white p-5">
        <div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-semibold text-slate-800">Workflow history</h2><button className="text-[11px] text-blue-600" onClick={workflows.reload}>Refresh</button></div>
        <DataState loading={workflows.loading} error={workflows.error} onRetry={workflows.reload}>
          {!workflows.data?.length ? <p className="py-6 text-center text-xs text-slate-400">No AI workflows have been run.</p> : <div className="space-y-3">
            {workflows.data.map((run) => <article key={run.id} className="rounded-md border border-slate-100 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div><p className="text-xs font-medium text-slate-800">{run.workflow.name.replaceAll("_", " ")}</p><p className="mt-1 text-[10px] text-slate-400">{run.currentStep ?? "No active step"} · {formatDate(run.createdAt)}</p></div>
                <StatusPill status={run.status} />
              </div>
              {run.errorMessage && <p className="mt-2 text-[11px] text-rose-700">{run.errorMessage}</p>}
              {run.state?.delivery && <p className="mt-2 text-[11px] text-slate-600">
                Delivery: {run.state.delivery.phase?.replaceAll("_", " ") ?? "in progress"}
                {typeof run.state.delivery.completed_tasks === "number" && typeof run.state.delivery.total_tasks === "number"
                  ? ` · ${run.state.delivery.completed_tasks}/${run.state.delivery.total_tasks} tasks complete`
                  : ""}
                {run.state.delivery.cancelled_tasks ? ` · ${run.state.delivery.cancelled_tasks} cancelled` : ""}
                {run.state.delivery.next_action ? ` · Next: ${run.state.delivery.next_action}` : ""}
              </p>}
              {!!run.steps.length && <div className="mt-3 flex flex-wrap gap-1">{run.steps.map((step) => <span key={step.id} className="rounded bg-slate-50 px-2 py-1 text-[10px] text-slate-500">{step.stepKey}: {step.status}</span>)}</div>}
              {!!run.agentRuns.length && <p className="mt-2 text-[10px] text-slate-500">Agents: {run.agentRuns.map((agent) => `${agent.agentName} (${agent.status.toLowerCase()})`).join(" · ")}</p>}
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                {run.status === "FAILED" && <Button variant="secondary" disabled={actionRunId === run.id} onClick={() => void controlWorkflow(run, "retry")}>Retry</Button>}
                {run.status === "RUNNING" && <Button variant="secondary" disabled={actionRunId === run.id} onClick={() => void controlWorkflow(run, "resume")}>Continue</Button>}
                {!["COMPLETED", "CANCELLED"].includes(run.status) && <Button variant="secondary" disabled={actionRunId === run.id} onClick={() => void controlWorkflow(run, "cancel")}>Cancel</Button>}
              </div>
            </article>)}
          </div>}
        </DataState>
      </section>
    </div>
  </ModulePage>;
}

