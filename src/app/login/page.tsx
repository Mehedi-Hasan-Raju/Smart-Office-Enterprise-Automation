"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { login } from "@/lib/api";
import { useSession } from "@/components/session-provider";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const { user, ready } = useSession();

  useEffect(() => {
    if (ready && user) router.replace("/dashboard");
  }, [ready, router, user]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await login(email.trim(), password);
      router.replace("/dashboard");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to sign in");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen bg-white lg:grid-cols-[1fr_1fr]">
      <section className="hidden flex-col justify-between bg-[#111a2e] p-12 text-white lg:flex">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 place-items-center rounded-lg bg-blue-500 font-bold">S</span>
          <span className="text-lg font-semibold">Synapse<span className="text-blue-300">OS</span></span>
        </div>
        <div className="max-w-lg">
          <p className="text-xs font-semibold uppercase tracking-[.2em] text-blue-300">One workspace. Clear direction.</p>
          <h1 className="mt-5 text-5xl font-semibold leading-[1.12] tracking-[-.05em]">Run your company with clarity.</h1>
          <p className="mt-5 max-w-md text-sm leading-7 text-slate-300">A connected workspace for people, projects, delivery and operational intelligence.</p>
        </div>
        <p className="text-xs text-slate-500">SynapseOS · Company operations platform</p>
      </section>
      <section className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-[390px]">
          <div className="mb-9 flex items-center gap-3 lg:hidden">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-[#315efb] font-bold text-white">S</span>
            <span className="text-lg font-semibold">SynapseOS</span>
          </div>
          <div className="mb-8">
            <div className="mb-5 grid h-11 w-11 place-items-center rounded-lg bg-blue-50 text-[#315efb]"><ShieldCheck size={21} /></div>
            <h2 className="text-2xl font-semibold tracking-[-.04em] text-slate-900">Welcome back</h2>
            <p className="mt-2 text-sm text-slate-500">Sign in to your company workspace.</p>
          </div>
          <form onSubmit={submit} className="space-y-4">
            <label className="block">
              <span className="mb-2 block text-xs font-medium text-slate-700">Work email</span>
              <input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} className="h-11 w-full rounded-md border border-slate-200 px-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-50" />
            </label>
            <label className="block">
              <span className="mb-2 block text-xs font-medium text-slate-700">Password</span>
              <input type="password" autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} className="h-11 w-full rounded-md border border-slate-200 px-3 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-50" />
            </label>
            {error && <p role="alert" className="rounded-md bg-rose-50 p-3 text-xs text-rose-700">{error}</p>}
            <button disabled={busy} className="flex h-11 w-full items-center justify-center gap-2 rounded-md bg-[#315efb] text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60">
              {busy ? "Signing in…" : "Sign in"}<ArrowRight size={16} />
            </button>
          </form>
          <p className="mt-8 text-center text-[10px] text-slate-400">Protected company workspace · SynapseOS</p>
        </div>
      </section>
    </main>
  );
}
