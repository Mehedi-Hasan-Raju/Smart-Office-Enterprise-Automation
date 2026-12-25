"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity, Bot, BriefcaseBusiness, CheckSquare, ClipboardCheck, FileText,
  LayoutDashboard, Settings, ShieldCheck, Users, Workflow, X, CircleDollarSign,
} from "lucide-react";
import type { SessionUser } from "@/lib/api";

const items = [
  { label: "Workspace", links: [
    ["Overview", "/dashboard", LayoutDashboard],
    ["Projects", "/projects", BriefcaseBusiness],
    ["Tasks", "/tasks", CheckSquare],
    ["Team", "/team", Users],
  ] },
  { label: "Management", links: [
    ["People & HR", "/people", Users],
    ["Quality assurance", "/quality", ClipboardCheck],
    ["Finance", "/finance", CircleDollarSign],
    ["Approvals", "/approvals", ShieldCheck],
  ] },
  { label: "Intelligence", links: [
    ["AI command center", "/ai", Bot],
    ["Workflows", "/workflows", Workflow],
    ["Documents", "/documents", FileText],
    ["Activity log", "/activity", Activity],
  ] },
] as const;

const requiredPermissions: Record<string, string[]> = {
  "/ai": ["ai:use"],
  "/projects": ["projects:read"],
  "/tasks": ["tasks:read"],
  "/team": ["employees:read"],
  "/people": ["employees:read", "hr:read"],
  "/quality": ["qa:read"],
  "/finance": ["finance:read", "finance:expense:read", "finance:expense:submit", "finance:payroll:read"],
  "/approvals": ["approvals:read", "approvals:request"],
  "/workflows": ["workflow:read"],
  "/documents": ["documents:read"],
  "/activity": ["audit:read"],
  "/settings": ["company:manage", "departments:read", "agents:manage"],
};

export function Sidebar({ open, onClose, user }: { open: boolean; onClose: () => void; user: SessionUser | null }) {
  const path = usePathname();
  const initials = user?.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "U";
  const canAccess = (href: string) => {
    const required = requiredPermissions[href];
    return !required || required.some((permission) => user?.permissions.includes(permission));
  };
  return (
    <>
      <div onClick={onClose} className={`fixed inset-0 z-30 bg-black/30 lg:hidden ${open ? "block" : "hidden"}`} />
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-[250px] flex-col bg-[var(--nav)] text-white transition-transform lg:translate-x-0 ${open ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex h-[72px] items-center justify-between border-b border-white/10 px-6">
          <Link href="/dashboard" onClick={onClose} className="flex items-center gap-3">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-blue-500 font-bold">S</span>
            <span className="text-[16px] font-semibold tracking-tight">Synapse<span className="text-blue-300">OS</span></span>
          </Link>
          <button onClick={onClose} className="lg:hidden" aria-label="Close navigation"><X size={19} /></button>
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-5">
          {items.map((group) => (
            <section key={group.label} className="mb-6">
              <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[.14em] text-slate-500">{group.label}</p>
              {group.links.filter(([, href]) => canAccess(href)).map(([label, href, Icon]) => (
                <Link
                  onClick={onClose}
                  key={href}
                  href={href}
                  className={`mb-1 flex items-center gap-3 rounded-md px-3 py-[10px] text-[13px] transition ${path === href ? "bg-white/10 font-medium text-white" : "text-slate-400 hover:bg-white/5 hover:text-white"}`}
                >
                  <Icon size={17} strokeWidth={1.8} />{label}
                </Link>
              ))}
            </section>
          ))}
        </nav>
        <div className="border-t border-white/10 p-3">
          {canAccess("/settings") && <Link href="/settings" onClick={onClose} className={`flex items-center gap-3 rounded-md px-3 py-3 text-sm hover:bg-white/5 ${path === "/settings" ? "text-white" : "text-slate-400"}`}>
            <Settings size={17} />Settings
          </Link>}
          <div className="mt-2 flex items-center gap-3 rounded-lg bg-white/5 p-3">
            <div className="grid h-8 w-8 place-items-center rounded-full bg-slate-600 text-xs font-semibold">{initials}</div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium">{user?.name ?? "Workspace user"}</p>
              <p className="truncate text-[10px] text-slate-400">{user?.roles.join(" · ") || "Member"}</p>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
