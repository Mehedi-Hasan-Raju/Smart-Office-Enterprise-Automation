const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000/api/v1").replace(/\/$/, "");

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  roles: string[];
  permissions: string[];
  status?: string;
};

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly details?: unknown) {
    super(message);
    this.name = "ApiError";
  }
}

const TOKEN_KEY = "synapse_token";
const USER_KEY = "synapse_user";
let refreshRequest: Promise<boolean> | null = null;
let restoreRequest: Promise<SessionUser | null> | null = null;

function emitAuthChange() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("synapse:auth-change"));
}

export function getAccessToken(): string | null {
  return typeof window === "undefined" ? null : localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser(): SessionUser | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    const user = normalizeSessionUser(JSON.parse(raw) as unknown);
    localStorage.setItem(USER_KEY, JSON.stringify(user));
    return user;
  } catch {
    localStorage.removeItem(USER_KEY);
    return null;
  }
}

function normalizeSessionUser(value: unknown): SessionUser {
  if (typeof value !== "object" || value === null) throw new Error("Invalid session user");
  const candidate = value as Partial<SessionUser>;
  if (
    typeof candidate.id !== "string" ||
    typeof candidate.name !== "string" ||
    typeof candidate.email !== "string"
  ) {
    throw new Error("Invalid session user");
  }
  return {
    id: candidate.id,
    name: candidate.name,
    email: candidate.email,
    roles: Array.isArray(candidate.roles)
      ? candidate.roles.filter((role): role is string => typeof role === "string")
      : [],
    permissions: Array.isArray(candidate.permissions)
      ? candidate.permissions.filter((permission): permission is string => typeof permission === "string")
      : [],
    ...(typeof candidate.status === "string" ? { status: candidate.status } : {}),
  };
}

export function saveSession(token: string, user: SessionUser): SessionUser {
  const normalizedUser = normalizeSessionUser(user);
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(normalizedUser));
  emitAuthChange();
  return normalizedUser;
}

export function clearSession() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  emitAuthChange();
}

async function refreshSession(): Promise<boolean> {
  if (refreshRequest) return refreshRequest;
  refreshRequest = (async () => {
    try {
      const response = await fetch(`${API_URL}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
      });
      if (!response.ok) {
        clearSession();
        return false;
      }
      const result = await response.json() as { token: string; user: SessionUser };
      saveSession(result.token, result.user);
      return true;
    } catch {
      clearSession();
      return false;
    } finally {
      refreshRequest = null;
    }
  })();
  return refreshRequest;
}

export function restoreSession(): Promise<SessionUser | null> {
  if (restoreRequest) return restoreRequest;
  restoreRequest = (async () => {
    const cachedUser = getStoredUser();
    if (getAccessToken() && cachedUser) return cachedUser;

    if (!getAccessToken()) {
      return (await refreshSession()) ? getStoredUser() : null;
    }

    try {
      const currentUser = await apiGet<SessionUser>("/auth/me");
      const token = getAccessToken();
      return token ? saveSession(token, currentUser) : null;
    } catch {
      clearSession();
      return null;
    }
  })().finally(() => {
    restoreRequest = null;
  });
  return restoreRequest;
}

async function send<T>(path: string, init: RequestInit, allowRefresh: boolean): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(`${API_URL}${path.startsWith("/") ? path : `/${path}`}`, {
    ...init,
    headers,
    credentials: "include",
    cache: "no-store",
  });
  const isAuthExchange = ["/auth/login", "/auth/refresh", "/auth/logout"].includes(path);
  if (response.status === 401 && allowRefresh && !isAuthExchange) {
    if (await refreshSession()) return send<T>(path, init, false);
    if (typeof window !== "undefined") window.dispatchEvent(new Event("synapse:unauthorized"));
  }
  if (response.status === 204) return undefined as T;

  const contentType = response.headers.get("content-type") ?? "";
  const body: unknown = contentType.includes("application/json")
    ? await response.json()
    : await response.text();
  if (!response.ok) {
    const message = typeof body === "object" && body !== null && "message" in body &&
      typeof body.message === "string"
      ? body.message
      : `Request failed (${response.status})`;
    throw new ApiError(message, response.status, body);
  }
  return body as T;
}

export function apiGet<T>(path: string) {
  return send<T>(path, { method: "GET" }, true);
}

export function apiPost<T>(path: string, body?: unknown, headers?: HeadersInit) {
  return send<T>(path, {
    method: "POST",
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  }, true);
}

export function apiPatch<T>(path: string, body: unknown) {
  return send<T>(path, { method: "PATCH", body: JSON.stringify(body) }, true);
}

export function apiPut<T>(path: string, body: unknown) {
  return send<T>(path, { method: "PUT", body: JSON.stringify(body) }, true);
}

export function apiDelete<T>(path: string) {
  return send<T>(path, { method: "DELETE" }, true);
}

export async function login(email: string, password: string) {
  const result = await apiPost<{ token: string; user: SessionUser }>("/auth/login", { email, password });
  return saveSession(result.token, result.user);
}

export async function logout() {
  try {
    await apiPost<void>("/auth/logout");
  } finally {
    clearSession();
  }
}
