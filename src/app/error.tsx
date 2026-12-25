"use client";

import { useEffect } from "react";
import Link from "next/link";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled app error:", error);
  }, [error]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6">
      <section className="w-full max-w-md rounded-xl border border-[var(--line)] bg-white p-8 text-center shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wider text-rose-600">Something went wrong</p>
        <h1 className="mt-2 text-lg font-semibold text-slate-900">Unable to load this page</h1>
        <p className="mt-2 text-xs leading-5 text-slate-500">
          {error.message || "An unexpected error occurred. Please try again."}
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <button
            type="button"
            onClick={reset}
            className="inline-flex min-h-9 items-center justify-center rounded-md bg-[#315efb] px-4 text-xs font-medium text-white transition hover:bg-blue-700"
          >
            Try again
          </button>
          <Link
            href="/dashboard"
            className="inline-flex min-h-9 items-center justify-center rounded-md border border-[var(--line)] bg-white px-4 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
          >
            Dashboard
          </Link>
        </div>
      </section>
    </main>
  );
}
