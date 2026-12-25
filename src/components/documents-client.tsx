"use client";

import { useState } from "react";
import { Search, Trash2 } from "lucide-react";
import { apiDelete, apiPost } from "@/lib/api";
import { useResource } from "@/lib/use-resource";
import { Button, ConfirmDialog, DataState, Field, Form, Modal, Notice, SelectField, TextArea } from "./primitives";
import { formatDate, ModulePage, RecordsTable, useSessionUser } from "./workspace-kit";
import type { Column } from "./workspace-kit";
import type { Project } from "./types";

type DocumentRow = { id: string; title: string; source?: string | null; projectId?: string | null; createdAt: string; updatedAt: string; createdBy?: { name: string } };
type DocumentDetail = DocumentRow & { content: string; chunks?: { content: string; chunkIndex: number }[] };
type SearchHit = { id: string; title: string; source?: string | null; projectId?: string | null; chunkIndex: number; excerpt: string };

export function DocumentsClient() {
  const resource = useResource<DocumentRow[]>("/documents");
  const projects = useResource<Project[]>("/projects");
  const user = useSessionUser();
  const [creating, setCreating] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [query, setQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<DocumentRow | null>(null);
  const [deleting, setDeleting] = useState(false);
  const canWrite = user?.permissions.includes("documents:write") ?? false;

  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await apiPost("/documents", {
        title: String(form.get("title")).trim(),
        content: String(form.get("content")).trim(),
        source: String(form.get("source") || "") || undefined,
        projectId: String(form.get("projectId") || "") || undefined,
      });
      setCreating(false);
      resource.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create document");
    } finally {
      setSaving(false);
    }
  }

  async function searchDocuments(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearching(true);
    setSearchError("");
    try {
      setSearchResults(await apiPost<SearchHit[]>("/documents/search", { query: query.trim(), take: 20 }));
    } catch (cause) {
      setSearchError(cause instanceof Error ? cause.message : "Search failed");
    } finally {
      setSearching(false);
    }
  }

  async function confirmDeleteDocument() {
    if (!pendingDelete) return;
    setDeleting(true);
    setError("");
    try {
      await apiDelete(`/documents/${encodeURIComponent(pendingDelete.id)}`);
      resource.reload();
      if (searchResults) setSearchResults(searchResults.filter((item) => item.id !== pendingDelete.id));
      setPendingDelete(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not delete document");
    } finally {
      setDeleting(false);
    }
  }

  const columns: Column<DocumentRow>[] = [
    { label: "Document", render: (row) => <button onClick={() => setSelectedId(row.id)} className="text-left font-medium text-slate-800 hover:text-blue-700">{row.title}<span className="mt-1 block text-[10px] font-normal text-slate-400">{row.source ?? "No source"}</span></button> },
    { label: "Project", render: (row) => projects.data?.find((project) => project.id === row.projectId)?.name ?? (row.projectId ? "Project document" : "Company") },
    { label: "Created by", render: (row) => row.createdBy?.name ?? "—" },
    { label: "Updated", render: (row) => formatDate(row.updatedAt) },
    { label: "Action", render: (row) => canWrite ? <Button variant="ghost" aria-label={`Delete ${row.title}`} onClick={() => setPendingDelete(row)}><Trash2 size={14} /></Button> : "—" },
  ];

  return <ModulePage title="Documents" description="Create and search project knowledge and company documentation." action={canWrite ? <Button onClick={() => { setError(""); setCreating(true); }}>Add document</Button> : undefined}>
    {error && <div className="mb-4"><Notice>{error}</Notice></div>}
    <section className="mb-5 rounded-lg border border-[var(--line)] bg-white p-4">
      <h2 className="mb-3 text-xs font-semibold text-slate-800">Search document content</h2>
      <Form onSubmit={(event) => void searchDocuments(event)} className="flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1"><Search className="absolute left-3 top-3 text-slate-400" size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} minLength={2} placeholder="Search at least two characters…" className="h-10 w-full rounded-md border border-[var(--line)] pl-9 pr-3 text-xs outline-none focus:border-blue-400" /></div>
        <Button disabled={searching || query.trim().length < 2}>{searching ? "Searching…" : "Search"}</Button>
      </Form>
      {searchError && <p role="alert" className="mt-3 text-xs text-rose-700">{searchError}</p>}
      {searchResults && <div className="mt-4 space-y-2">{searchResults.length === 0 ? <p className="text-xs text-slate-400">No matching passages.</p> : searchResults.map((hit, index) => <button key={`${hit.id}-${hit.chunkIndex}-${index}`} onClick={() => setSelectedId(hit.id)} className="block w-full rounded-md border border-slate-100 p-3 text-left hover:bg-slate-50"><span className="text-xs font-semibold text-slate-800">{hit.title}</span><span className="mt-1 block line-clamp-3 text-[11px] leading-5 text-slate-500">{hit.excerpt}</span></button>)}</div>}
    </section>
    <section className="rounded-lg border border-[var(--line)] bg-white p-4">
      <RecordsTable rows={resource.data ?? []} columns={columns} loading={resource.loading} error={resource.error} onRetry={resource.reload} emptyText="No documents are available yet." />
    </section>
    {creating && <Modal title="Create document" onClose={() => setCreating(false)}>
      <Form onSubmit={(event) => void create(event)} className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" name="title" required minLength={2} className="sm:col-span-2" />
        <Field label="Source (optional)" name="source" placeholder="URL, file name, or reference" className="sm:col-span-2" />
        <SelectField label="Project (optional)" name="projectId" defaultValue=""><option value="">Company document</option>{(projects.data ?? []).map((project) => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}</SelectField>
        <TextArea label="Content" name="content" required minLength={1} maxLength={100000} className="sm:col-span-2 min-h-48" />
        {error && <div className="sm:col-span-2"><Notice>{error}</Notice></div>}
        <div className="flex justify-end gap-2 sm:col-span-2"><Button type="button" variant="secondary" onClick={() => setCreating(false)}>Cancel</Button><Button disabled={saving}>{saving ? "Saving…" : "Create document"}</Button></div>
      </Form>
    </Modal>}
    {selectedId && <DocumentDetails id={selectedId} onClose={() => setSelectedId("")} />}
    {pendingDelete && (
      <ConfirmDialog
        title="Delete document"
        message={`Delete “${pendingDelete.title}”? This action cannot be undone.`}
        confirmLabel="Delete"
        loading={deleting}
        onConfirm={() => void confirmDeleteDocument()}
        onCancel={() => setPendingDelete(null)}
      />
    )}
  </ModulePage>;
}

function DocumentDetails({ id, onClose }: { id: string; onClose: () => void }) {
  const resource = useResource<DocumentDetail>(`/documents/${encodeURIComponent(id)}`);
  return <Modal title={resource.data?.title ?? "Document"} onClose={onClose}>
    <DataState loading={resource.loading} error={resource.error} onRetry={resource.reload}>
      {resource.data && <article className="space-y-4">
        <div className="text-[10px] text-slate-400">{resource.data.source ?? "No source"} · Updated {formatDate(resource.data.updatedAt)}</div>
        <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap rounded-md bg-slate-50 p-4 text-xs leading-6 text-slate-700">{resource.data.content}</pre>
      </article>}
    </DataState>
  </Modal>;
}
