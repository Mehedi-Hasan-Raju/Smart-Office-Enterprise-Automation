"use client";

import { useResource } from "@/lib/use-resource";
import { useState } from "react";
import { Button, DataState, Form, Notice, TextArea } from "./primitives";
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

type RoutedResponse = { agent?: string; notice?: string; requires_approval?: boolean; [key: string]: unknown };

export function AiClient() {
  const [message, setMessage] = useState("");
  const [result, setResult] = useState<RoutedResponse | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const user = useSessionUser();

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user || message.trim().length < 2) return;
    setBusy(true);
    setError("");
    setResult(null);
    try {
      const base = (process.env.NEXT_PUBLIC_AI_ENGINE_URL ?? "http://localhost:8000").replace(/\/$/, "");
      const response = await fetch(`${base}/api/v1/assistant/route`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: message.trim(), user_id: user.id, role: user.roles[0] ?? "MEMBER", context: { source: "workspace" } }),
      });
      const body = await response.json() as RoutedResponse & { detail?: string };
      if (!response.ok) throw new Error(body.detail ?? "Agent routing failed");
      setResult(body);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reach the AI engine");
    } finally {
      setBusy(false);
    }
  }

  return <ModulePage eyebrow="Intelligence" title="AI command center" description="Route a request to the role-specific agent. This screen does not execute AI-proposed actions.">
    <div className="mx-auto max-w-4xl space-y-5">
      <section className="rounded-lg border border-[var(--line)] bg-white p-5">
        <p className="mb-3 text-[11px] text-slate-500">Acting account: <strong className="text-slate-700">{user?.name ?? "Loading…"}</strong> · {user?.roles.join(", ")}</p>
        <Form onSubmit={(event) => void submit(event)} className="space-y-3">
          <TextArea label="What would you like to route?" value={message} onChange={(event) => setMessage(event.target.value)} minLength={2} required placeholder="Ask the agent to analyze a project, suggest a workflow, or summarize visible operations…" className="min-h-36" />
          {error && <Notice>{error}</Notice>}
          <div className="flex justify-end"><Button disabled={busy || message.trim().length < 2}>{busy ? "Routing…" : "Route request"}</Button></div>
        </Form>
      </section>
      {result && <section className="rounded-lg border border-[var(--line)] bg-white p-5"><h2 className="text-sm font-semibold text-slate-800">Request routed</h2><p className="mt-2 text-sm text-slate-600">{result.agent ?? "Agent"}</p><p className="mt-3 text-xs leading-6 text-slate-500">{result.notice ?? "The request was accepted by the AI service."}</p><p className="mt-3 text-[10px] text-slate-400">Approval required: {result.requires_approval ? "Yes" : "No"}</p><pre className="mt-4 max-h-60 overflow-auto rounded bg-slate-50 p-3 text-[10px] text-slate-500">{JSON.stringify(result, null, 2)}</pre></section>}
    </div>
  </ModulePage>;
}

