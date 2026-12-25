"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Bell, ChevronRight, LogOut, Menu, Search } from "lucide-react";
import { Sidebar } from "./sidebar";
import { Button, Modal } from "./primitives";
import { apiGet, apiPatch, logout } from "@/lib/api";
import { useSession } from "./session-provider";

const names: Record<string, string> = {
  dashboard: "Overview",
  projects: "Projects",
  tasks: "Tasks",
  team: "Team",
  people: "People & HR",
  quality: "Quality assurance",
  finance: "Finance",
  approvals: "Approvals",
  ai: "AI command center",
  activity: "Activity log",
  documents: "Documents",
  workflows: "Workflows",
  settings: "Settings",
};

type Notification = {
  id: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
};

const destinations = [
  ["Overview", "/dashboard"],
  ["AI command center", "/ai"],
  ["Projects", "/projects"],
  ["Tasks", "/tasks"],
  ["People & HR", "/people"],
  ["Quality assurance", "/quality"],
  ["Finance", "/finance"],
  ["Approvals", "/approvals"],
  ["Workflows", "/workflows"],
  ["Documents", "/documents"],
  ["Activity log", "/activity"],
  ["Settings", "/settings"],
] as const;
const destinationPermissions: Record<string, string[]> = {
  "/ai": ["ai:use"],
  "/projects": ["projects:read"], "/tasks": ["tasks:read"], "/team": ["employees:read"],
  "/people": ["employees:read", "hr:read"], "/quality": ["qa:read"],
  "/finance": ["finance:read", "finance:expense:read", "finance:expense:submit", "finance:payroll:read"],
  "/approvals": ["approvals:read", "approvals:request"], "/workflows": ["workflow:read"],
  "/documents": ["documents:read"], "/activity": ["audit:read"],
  "/settings": ["company:manage", "departments:read", "agents:manage"],
};

export function AppShell({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [notificationError, setNotificationError] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const path = usePathname();
  const router = useRouter();
  const { user, ready } = useSession();
  const key = path.split("/")[1] || "dashboard";

  useEffect(() => {
    if (ready && !user) router.replace("/login");
  }, [ready, router, user]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setSearchOpen(true);
      }
      if (event.key === "Escape") {
        setSearchOpen(false);
        setNotificationsOpen(false);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const availableDestinations = useMemo(() => destinations.filter(([, href]) => {
    const required = destinationPermissions[href];
    return !required || required.some((permission) => user?.permissions.includes(permission));
  }), [user]);
  const filteredDestinations = useMemo(
    () => availableDestinations.filter(([label]) => label.toLowerCase().includes(search.toLowerCase())),
    [availableDestinations, search],
  );

  async function loadNotifications() {
    setNotificationError("");
    try {
      setNotifications(await apiGet<Notification[]>("/notifications?take=50"));
    } catch (error) {
      setNotificationError(error instanceof Error ? error.message : "Could not load notifications");
    }
  }

  async function toggleNotifications() {
    const next = !notificationsOpen;
    setNotificationsOpen(next);
    if (next) await loadNotifications();
  }

  async function markRead(notification: Notification) {
    if (notification.readAt) return;
    try {
      await apiPatch(`/notifications/${encodeURIComponent(notification.id)}/read`, {});
      setNotifications((current) => current.map((item) =>
        item.id === notification.id ? { ...item, readAt: new Date().toISOString() } : item,
      ));
    } catch (error) {
      setNotificationError(error instanceof Error ? error.message : "Could not mark notification as read");
    }
  }

  async function signOut() {
    try {
      await logout();
    } catch (error) {
      setNotificationError(error instanceof Error ? `Session cleared locally; server sign-out failed: ${error.message}` : "Session cleared locally; server sign-out failed.");
    } finally {
      router.replace("/login");
    }
  }

  if (!ready || !user) {
    return <main className="grid min-h-screen place-items-center text-xs text-slate-400">Loading your workspace…</main>;
  }

  return (
    <div>
      <Sidebar open={open} onClose={() => setOpen(false)} user={user} />
      <div className="min-h-screen lg:pl-[250px]">
        <header className="sticky top-0 z-20 flex h-[72px] items-center justify-between border-b border-[var(--line)] bg-white/95 px-5 backdrop-blur md:px-8">
          <div className="flex items-center gap-3">
            <button onClick={() => setOpen(true)} className="text-slate-600 lg:hidden" aria-label="Open navigation"><Menu size={21} /></button>
            <div className="flex items-center gap-2 text-xs text-slate-400">
              <span>Workspace</span><ChevronRight size={13} />
              <span className="font-semibold text-slate-700">{names[key] ?? "Workspace"}</span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setSearchOpen(true)}
              className="hidden h-9 w-56 items-center gap-2 rounded-md border border-[var(--line)] px-3 text-left md:flex"
              aria-label="Search workspace"
            >
              <Search size={15} className="text-slate-400" />
              <span className="text-xs text-slate-400">Search workspace…</span>
              <kbd className="ml-auto rounded border px-1 text-[10px] text-slate-400">⌘ K</kbd>
            </button>
            {user?.permissions.includes("notifications:read") && <div className="relative">
              <button onClick={() => void toggleNotifications()} className="relative rounded-md p-2 text-slate-500 hover:bg-slate-50" aria-label="Notifications">
                <Bell size={18} />
                {notifications.some((item) => !item.readAt) && <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-blue-600" />}
              </button>
              {notificationsOpen && (
                <section className="absolute right-0 top-11 z-40 w-[min(90vw,360px)] rounded-lg border border-[var(--line)] bg-white p-3 shadow-xl">
                  <div className="flex items-center justify-between px-1 pb-2">
                    <h2 className="text-xs font-semibold text-slate-800">Notifications</h2>
                    <button className="text-[10px] text-blue-600" onClick={() => void loadNotifications()}>Refresh</button>
                  </div>
                  {notificationError && <p className="mb-2 rounded bg-rose-50 p-2 text-[10px] text-rose-700">{notificationError}</p>}
                  {notifications.length === 0 && !notificationError
                    ? <p className="px-1 py-6 text-center text-xs text-slate-400">You’re all caught up.</p>
                    : <div className="max-h-[55vh] space-y-1 overflow-y-auto">
                      {notifications.map((item) => (
                        <button key={item.id} onClick={() => void markRead(item)} className="block w-full rounded-md p-2 text-left hover:bg-slate-50">
                          <span className={`block text-xs ${item.readAt ? "font-medium text-slate-600" : "font-semibold text-slate-900"}`}>{item.title}</span>
                          <span className="mt-1 block text-[11px] leading-5 text-slate-500">{item.body}</span>
                          <span className="mt-1 block text-[10px] text-slate-400">{new Date(item.createdAt).toLocaleString()}</span>
                        </button>
                      ))}
                    </div>}
                </section>
              )}
            </div>}
            <Button variant="secondary" onClick={() => void signOut()} title="Sign out" className="px-2.5">
              <span className="hidden max-w-32 truncate sm:block">{user?.name}</span><LogOut size={15} />
            </Button>
          </div>
        </header>
        <main className="mx-auto max-w-[1440px] px-5 py-7 md:px-8 md:py-9">{children}</main>
      </div>
      {searchOpen && (
        <Modal title="Search workspace" onClose={() => { setSearchOpen(false); setSearch(""); }}>
          <input
            autoFocus
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Find a workspace area…"
            className="mb-3 h-10 w-full rounded-md border border-[var(--line)] px-3 text-sm outline-none focus:border-blue-400"
          />
          <div className="space-y-1">
            {filteredDestinations.map(([label, href]) => (
              <button key={href} onClick={() => { setSearchOpen(false); setSearch(""); router.push(href); }} className="block w-full rounded-md px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-50">
                {label}
              </button>
            ))}
            {filteredDestinations.length === 0 && <p className="p-3 text-xs text-slate-400">No workspace areas match.</p>}
          </div>
        </Modal>
      )}
    </div>
  );
}
