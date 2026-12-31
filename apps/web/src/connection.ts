// Vigila si Kora está encendida. Pregunta seguido mientras no contesta y, cuando ya está, de vez en cuando.
import { useEffect, useState } from "react";
import { fetchPermissions, fetchUsers, type Permissions, type User } from "./api.ts";

const OFFLINE_POLL_MS = 2_000;
const ONLINE_POLL_MS = 8_000;

// "starting": todavía no contesta por primera vez. "down": ya había contestado y dejó de hacerlo.
export type ConnectionStatus = "starting" | "ready" | "down";

export function useConnection() {
  const [status, setStatus] = useState<ConnectionStatus>("starting");
  const [users, setUsers] = useState<User[]>([]);
  const [permissions, setPermissions] = useState<Permissions | null>(null);
  // Al cambiar, se pregunta de inmediato.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    let timer = 0;
    const check = async () => {
      let answered = true;
      try {
        const [newUsers, newPermissions] = await Promise.all([fetchUsers(), fetchPermissions()]);
        if (!active) return;
        setUsers(newUsers);
        setPermissions(newPermissions);
        setStatus("ready");
      } catch {
        answered = false;
        if (active) setStatus((previous) => (previous === "starting" ? "starting" : "down"));
      }
      if (active) timer = window.setTimeout(check, answered ? ONLINE_POLL_MS : OFFLINE_POLL_MS);
    };
    check();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [attempt]);

  return { status, users, permissions, checkNow: () => setAttempt((previous) => previous + 1) };
}
