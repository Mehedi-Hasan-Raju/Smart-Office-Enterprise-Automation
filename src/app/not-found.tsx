import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-6">
      <section className="w-full max-w-md rounded-xl border border-[var(--line)] bg-white p-8 text-center shadow-sm">
        <p className="text-xs font-semibold uppercase tracking-wider text-[#315efb]">404</p>
        <h1 className="mt-2 text-lg font-semibold text-slate-900">Page not found</h1>
        <p className="mt-2 text-xs leading-5 text-slate-500">
          The page you are looking for doesn&apos;t exist or may have been moved.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Link
            href="/dashboard"
            className="inline-flex min-h-9 items-center justify-center rounded-md bg-[#315efb] px-4 text-xs font-medium text-white transition hover:bg-blue-700"
          >
            Go to Dashboard
          </Link>
        </div>
      </section>
    </main>
  );
}
