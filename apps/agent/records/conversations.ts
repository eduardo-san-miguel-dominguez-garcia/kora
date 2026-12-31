// Las conversaciones: de quién es cada una y qué mensajes anteriores recibe Kora.
import type { CompletedCall } from "../agent/agent.ts";
import { db } from "@kora/database/connection";

// Un intercambio son dos mensajes, el de la persona y el de Kora, y las herramientas que Kora pidió entre los dos.
export type Exchange = { message: string; response: string; tools: CompletedCall[] };
export const MAX_EXCHANGES = 5;

export async function startConversation(userId: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>("INSERT INTO conversations (user_id) VALUES ($1) RETURNING id", [userId]);
  return rows[0]!.id;
}

// Devuelve null igual si no existe, si es de otra persona o si el ID está mal escrito.
export async function findConversation(id: string, userId: string): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    "SELECT id FROM conversations WHERE id::text = lower($1) AND user_id = $2",
    [id, userId],
  );
  return rows[0]?.id ?? null;
}

// Cuántos mensajes tiene la conversación, también los que fallaron, y cuántos tokens lleva.
export async function readUsage(conversationId: string): Promise<{ messages: number; tokens: number }> {
  const { rows } = await db.query<{ messages: number; tokens: number }>(
    `SELECT count(*)::int AS messages, coalesce(sum(coalesce(input_tokens, 0) + coalesce(output_tokens, 0)), 0)::int AS tokens
     FROM messages
     WHERE conversation_id = $1`,
    [conversationId],
  );
  return rows[0]!;
}

// Quedan fuera los errores, los ataques con su respuesta fija y los mensajes con correo: la respuesta de Kora repite lo que dice el correo.
export async function readHistory(conversationId: string): Promise<Exchange[]> {
  const { rows } = await db.query<Exchange>(
    `SELECT message, response, coalesce(tools, '[]') AS tools
     FROM messages
     WHERE conversation_id = $1 AND response IS NOT NULL AND error IS NULL
       AND attack_detected = false AND email_id IS NULL
     ORDER BY id DESC
     LIMIT ${MAX_EXCHANGES}`,
    [conversationId],
  );
  return rows.reverse();
}
