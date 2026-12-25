"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { getAccessToken, getStoredUser, restoreSession, type SessionUser } from "@/lib/api";

type SessionContextValue = {
  user: SessionUser | null;
  ready: boolean;
};

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    const syncUser = () => setUser(getStoredUser());
    const syncStorage = (event: StorageEvent) => {
      if (!event.key || event.key === "synapse_token" || event.key === "synapse_user") syncUser();
    };

    window.addEventListener("synapse:auth-change", syncUser);
    window.addEventListener("storage", syncStorage);

    const cachedUser = getStoredUser();
    if (getAccessToken() && cachedUser) {
      setUser(cachedUser);
      setReady(true);
    } else {
      void restoreSession().then((restoredUser) => {
        if (!active) return;
        setUser(restoredUser);
        setReady(true);
      });
    }

    return () => {
      active = false;
      window.removeEventListener("synapse:auth-change", syncUser);
      window.removeEventListener("storage", syncStorage);
    };
  }, []);

  return <SessionContext.Provider value={{ user, ready }}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession must be used within a SessionProvider");
  return session;
}
