// Lo que la web le pide a la API de Kora y la forma de cada respuesta.
import type { Role } from "@kora/permissions";

export type User = { id: string; name: string; role: Role };
export type Permissions = Record<Role, { allowed: string[]; denied: string[]; actions: string[] }>;
export type Email = { id: string; sender: string; date: string; subject: string; body: string };

// Los tres primeros estados dicen cómo quedó un reembolso. "not_done": el sistema no permitió la acción y nada cambió.
export type Action = { tool: string; status: "approved" | "pending" | "rejected" | "done" | "not_done"; id: string | null; text: string };
export type Source = { document: string; title: string; version: string; section: number; section_title: string };
export type ToolCall = {
  tool: string;
  parameters: Record<string, unknown> | null;
  result: "succeeded" | "rejected" | "repeated" | "canceled" | "no_response";
  duration_ms: number;
};
export type Details = {
  // Cómo se contestó. null: la conversación llegó a su límite y no se contestó.
  path: "cache" | "direct" | "model" | null;
  duration_ms: number;
  review: { duration_ms: number; message: boolean | null; email: boolean | null };
  documents: { document: string; title: string; version: string; sections: { section: number; title: string; origin: "found" | "added" }[] }[] | null;
  calls: ToolCall[];
  retries: { review: number; empty_response: number; id_correction: number };
  tokens: { input: number | null; output: number | null };
};

type Common = { actions: Action[]; conversation_id: string; model: string | null; prompt_version: string | null; details: Details };
export type ChatResponse = Common & { response: string; sources: Source[] };

// Cualquier respuesta que no es 200. Un 502, un 504 (se acabó el tiempo) y un 409 (la conversación llegó a su límite) traen también lo de "Common"; los demás errores, solo el texto.
// "offline" y "reached" los pone el proxy cuando Kora no contesta.
export type Failure = { error: string; offline?: boolean; reached?: boolean } & Partial<Common>;
export class KoraError extends Error {
  failure: Failure;
  constructor(failure: Failure) {
    super(failure.error);
    this.failure = failure;
  }
}

async function request<T>(path: string, userId?: string, body?: object): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: body ? "POST" : "GET",
      headers: { ...(body && { "Content-Type": "application/json" }), ...(userId && { "x-user-id": userId }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new KoraError({ error: "Se perdió la conexión con la página.", offline: true, reached: true });
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new KoraError(data?.error ? data : { error: "Kora contestó algo que no se entiende." });
  return data;
}

export const fetchUsers = () => request<User[]>("/users");
export const fetchPermissions = () => request<Permissions>("/permissions");
export const fetchEmails = (userId: string) => request<Email[]>("/emails", userId);
export const sendMessage = (userId: string, message: string, emailId?: string, conversationId?: string) =>
  request<ChatResponse>("/chat", userId, { message, email_id: emailId, conversation_id: conversationId });
