"use client";

import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { useSession } from "./session-provider";
import { Button, DataState, Field } from "./primitives";
import { PageHeading, Panel, Status } from "./ui";

export function useSessionUser() {
  return useSession().user;
}

export function Tabs({
  values,
  active,
  onChange,
}: {
  values: { id: string; label: string }[];
  active: string;
  onChange: (id: string) => void;
}) {
  return (
    <div role="tablist" className="mb-5 flex gap-1 overflow-x-auto border-b border-[var(--line)]">
      {values.map((tab) => (
        <button key={tab.id} role="tab" aria-selected={active === tab.id} onClick={() => onChange(tab.id)} className={`whitespace-nowrap border-b-2 px-3 py-2.5 text-xs font-medium ${active === tab.id ? "border-blue-600 text-blue-700" : "border-transparent text-slate-500 hover:text-slate-800"}`}>
          {tab.label}
        </button>
      ))}
    </div>
  );
}

export type Column<T> = { label: string; render: (row: T) => ReactNode; className?: string };

export function RecordsTable<T>({
  rows,
  columns,
  loading,
  error,
  onRetry,
  emptyText = "No records yet.",
}: {
  rows: T[];
  columns: Column<T>[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  emptyText?: string;
}) {
  return (
    <DataState loading={loading} error={error} onRetry={onRetry}>
      {rows.length === 0
        ? <p className="py-8 text-center text-xs text-slate-400">{emptyText}</p>
        : <div className="-mx-2 overflow-x-auto">
          <table className="w-full min-w-[620px] text-left">
            <thead><tr className="bg-slate-50 text-[10px] uppercase tracking-wide text-slate-400">
              {columns.map((column, index) => <th key={`${column.label}-${index}`} className={`px-3 py-3 font-medium ${column.className ?? ""}`}>{column.label}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="hover:bg-slate-50/60">
                  {columns.map((column, colIndex) => <td key={`${colIndex}`} className={`px-3 py-3 text-xs text-slate-600 ${column.className ?? ""}`}>{column.render(row)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>}
    </DataState>
  );
}

export function ModulePage({
  eyebrow = "Company workspace",
  title,
  description,
  action,
  children,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  action?: ReactNode;
  children?: ReactNode;
}) {
  return <div><PageHeading eyebrow={eyebrow} title={title} description={description} action={action} />{children}</div>;
}

export function SearchPanel({
  title,
  sub,
  rows,
  searchKeys,
  children,
}: {
  title: string;
  sub?: string;
  rows: unknown[];
  searchKeys: (row: unknown) => string;
  children: (filteredRows: unknown[]) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? rows.filter((row) => searchKeys(row).toLowerCase().includes(needle)) : rows;
  }, [rows, query, searchKeys]);
  return (
    <Panel title={title} sub={sub} action={<div className="w-44"><Field label="Search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search records…" aria-label={`Search ${title}`} /></div>}>
      {children(filtered)}
    </Panel>
  );
}

export function ErrorAction({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return message ? <div role="alert" className="mb-3 flex items-center justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700"><span>{message}</span><Button variant="ghost" onClick={onDismiss}>Dismiss</Button></div> : null;
}

export function formatDate(value?: string | Date | null) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function formatMoney(value?: number | string | null, currency = "USD") {
  if (value === undefined || value === null || value === "") return "—";
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(value));
}

export function statusTone(status: string): "blue" | "green" | "amber" | "red" | "gray" {
  if (["ACTIVE", "COMPLETED", "PAID", "APPROVED", "VERIFIED", "PASS"].includes(status)) return "green";
  if (["PENDING", "ON_HOLD", "BLOCKED", "REVIEW", "IN_PROGRESS", "SENT"].includes(status)) return "amber";
  if (["REJECTED", "CANCELLED", "FAILED", "OVERDUE", "OPEN"].includes(status)) return "red";
  if (["PLANNING", "TODO", "ASSIGNED", "RUNNING"].includes(status)) return "blue";
  return "gray";
}

export function StatusPill({ status }: { status: string }) {
  return <Status tone={statusTone(status)}>{status.replaceAll("_", " ")}</Status>;
}
