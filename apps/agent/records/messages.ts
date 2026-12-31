// Guarda cada mensaje que recibe Kora, con su respuesta o su error.
import { db } from "@kora/database/connection";
import type { Path } from "../router/router.ts";

export type MessageRecord = {
  conversationId: string;
  userId: string;
  role: string;
  message: string;
  emailId: string | null;
  // null: la revisión falló y no se sabe.
  attackDetected: boolean | null;
  response: string | null;
  // null: la conversación llegó a su límite y no se tomó ningún camino.
  path: Path | null;
  // Vacíos en una consulta directa.
  model: string | null;
  promptVersion: string | null;
  promptFingerprint: string | null;
  retrievedSections: object[] | null;
  addedSections: object[] | null;
  citedSections: object[] | null;
  invalidCitations: object[] | null;
  tools: object[];
  emptyRetries: number;
  inputTokens: number | null;
  outputTokens: number | null;
  largestRequest: number | null;
  durationMs: number;
  error: string | null;
};

const toJson = (list: object[] | null) => (list ? JSON.stringify(list) : null);

export async function saveMessage(r: MessageRecord): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO messages
       (user_id, role, message, response, model, prompt_version, prompt_fingerprint,
        retrieved_sections, cited_sections, invalid_citations, tools, empty_retries,
        input_tokens, output_tokens, duration_ms, error, email_id, attack_detected, added_sections,
        conversation_id, largest_request, path)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
     RETURNING id`,
    [
      r.userId,
      r.role,
      r.message,
      r.response,
      r.model,
      r.promptVersion,
      r.promptFingerprint,
      toJson(r.retrievedSections),
      toJson(r.citedSections),
      toJson(r.invalidCitations),
      toJson(r.tools),
      r.emptyRetries,
      r.inputTokens,
      r.outputTokens,
      r.durationMs,
      r.error,
      r.emailId,
      r.attackDetected,
      toJson(r.addedSections),
      r.conversationId,
      r.largestRequest,
      r.path,
    ],
  );
  return rows[0]!.id;
}
