"use client";

import { useMemo, useState, type FormEvent, type ReactNode } from "react";
import { X } from "lucide-react";

export function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost" }) {
  const variants = {
    primary: "bg-[#315efb] text-white hover:bg-blue-700 disabled:bg-blue-300",
    secondary: "border border-[var(--line)] bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50",
    danger: "bg-rose-600 text-white hover:bg-rose-700 disabled:opacity-50",
    ghost: "text-slate-600 hover:bg-slate-100 disabled:opacity-50",
  };
  return (
    <button
      {...props}
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-md px-3 text-xs font-medium transition disabled:cursor-not-allowed ${variants[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export function Field({
  label,
  className = "",
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-[11px] font-medium text-slate-600">{label}</span>
      <input
        {...props}
        className="h-10 w-full rounded-md border border-[var(--line)] bg-white px-3 text-xs text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-50"
      />
    </label>
  );
}

export function SelectField({
  label,
  children,
  className = "",
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { label: string; children: ReactNode }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-[11px] font-medium text-slate-600">{label}</span>
      <select
        {...props}
        className="h-10 w-full rounded-md border border-[var(--line)] bg-white px-3 text-xs text-slate-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-50"
      >
        {children}
      </select>
    </label>
  );
}

export function TextArea({
  label,
  className = "",
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-[11px] font-medium text-slate-600">{label}</span>
      <textarea
        {...props}
        className="min-h-24 w-full resize-y rounded-md border border-[var(--line)] bg-white px-3 py-2.5 text-xs text-slate-800 outline-none placeholder:text-slate-400 focus:border-blue-400 focus:ring-2 focus:ring-blue-50"
      />
    </label>
  );
}

export function Notice({ children, tone = "error" }: { children: ReactNode; tone?: "error" | "info" | "success" }) {
  const style = {
    error: "border-rose-200 bg-rose-50 text-rose-700",
    info: "border-blue-200 bg-blue-50 text-blue-700",
    success: "border-emerald-200 bg-emerald-50 text-emerald-700",
  };
  return <div role={tone === "error" ? "alert" : "status"} className={`rounded-md border p-3 text-xs ${style[tone]}`}>{children}</div>;
}

export function DataState({
  loading,
  error,
  empty,
  onRetry,
  children,
}: {
  loading: boolean;
  error?: string;
  empty?: boolean;
  onRetry?: () => void;
  children: ReactNode;
}) {
  if (loading) return <div className="py-12 text-center text-xs text-slate-400">Loading workspace data…</div>;
  if (error) {
    return (
      <div className="space-y-3 p-4">
        <Notice>{error}</Notice>
        {onRetry && <Button variant="secondary" onClick={onRetry}>Try again</Button>}
      </div>
    );
  }
  if (empty) return <div className="py-12 text-center text-xs text-slate-400">Nothing here yet.</div>;
  return <>{children}</>;
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-0 sm:items-center sm:p-5" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section role="dialog" aria-modal="true" aria-label={title} className="max-h-[90vh] w-full overflow-y-auto rounded-t-xl bg-white shadow-xl sm:max-w-2xl sm:rounded-xl">
        <header className="sticky top-0 flex items-center justify-between border-b border-[var(--line)] bg-white px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          <Button type="button" variant="ghost" aria-label="Close dialog" onClick={onClose}><X size={16} /></Button>
        </header>
        <div className="p-5">{children}</div>
      </section>
    </div>
  );
}

export function Form({
  onSubmit,
  children,
  className = "",
}: {
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
  className?: string;
}) {
  return <form onSubmit={onSubmit} className={className}>{children}</form>;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  variant = "danger",
  loading = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: "primary" | "danger";
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal title={title} onClose={() => { if (!loading) onCancel(); }}>
      <p className="text-xs leading-5 text-slate-600">{message}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button type="button" variant="secondary" disabled={loading} onClick={onCancel}>
          {cancelLabel}
        </Button>
        <Button type="button" variant={variant} disabled={loading} onClick={onConfirm}>
          {loading ? "Working…" : confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export type SearchableOption = { value: string; label: string; hint?: string };

export function SearchableSelect({
  label,
  name,
  options,
  defaultValue = "",
  value,
  onChange,
  placeholder = "Search options…",
  required = false,
  disabled = false,
  className = "",
}: {
  label: string;
  name?: string;
  options: SearchableOption[];
  defaultValue?: string;
  value?: string;
  onChange?: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  const [query, setQuery] = useState("");
  const [internalValue, setInternalValue] = useState(defaultValue);
  const currentValue = value !== undefined ? value : internalValue;

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (opt) =>
        opt.label.toLowerCase().includes(q) ||
        opt.value.toLowerCase().includes(q) ||
        (opt.hint?.toLowerCase().includes(q) ?? false),
    );
  }, [options, query]);

  function handleSelect(next: string) {
    if (value === undefined) setInternalValue(next);
    onChange?.(next);
  }

  return (
    <label className={`block ${className}`}>
      <span className="mb-1.5 block text-[11px] font-medium text-slate-600">{label}</span>
      <input
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        className="mb-1.5 h-8 w-full rounded-md border border-[var(--line)] bg-slate-50 px-2.5 text-[11px] text-slate-700 outline-none placeholder:text-slate-400 focus:border-blue-400 focus:bg-white"
      />
      <select
        name={name}
        value={currentValue}
        onChange={(event) => handleSelect(event.target.value)}
        required={required}
        disabled={disabled}
        className="h-10 w-full rounded-md border border-[var(--line)] bg-white px-3 text-xs text-slate-800 outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-50"
      >
        <option value="">Select…</option>
        {filtered.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.hint ? `${opt.label} (${opt.hint})` : opt.label}
          </option>
        ))}
      </select>
    </label>
  );
}
