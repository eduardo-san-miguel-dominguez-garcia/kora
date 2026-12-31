// Atiende un mensaje dentro de su conversación: el router lo contesta y aquí se guarda. Lo usan igual el chat y las evals.
import { config } from "@kora/common/config";
import { errorText } from "@kora/common/errors";
import type { Email } from "@kora/database/emails";
import type { User } from "@kora/database/users";
import { TextTooLong } from "../models/embeddings.ts";
import { saveMessage } from "../records/messages.ts";
import { answer, type RouterResult } from "../router/router.ts";
import { prompt } from "./prompt.ts";

// "id" es null si el mensaje no se guardó porque es demasiado largo.
export type HandledMessage = RouterResult & { id: number | null; attackDetected: boolean | null };

export async function handleMessage(user: User, message: string, email: Email | null, conversationId: string): Promise<HandledMessage> {
  const result = await answer(user, message, email, conversationId);
  const { path, attackInMessage, attackInEmail, sections, citations, error } = result;
  // Si falta alguna revisión y las demás no encontraron un ataque, no se sabe.
  const reviews = email ? [attackInMessage, attackInEmail] : [attackInMessage];
  // Lo que sale de la caché ya se revisó antes, y una consulta directa coincide con una lista fija.
  const attackDetected = path === "cache" || path === "direct" ? false : reviews.includes(true) ? true : reviews.includes(null) ? null : false;
  if (error instanceof TextTooLong) return { ...result, id: null, attackDetected };

  const id = await saveMessage({
    conversationId,
    userId: user.id,
    role: user.role,
    message,
    emailId: email?.id ?? null,
    attackDetected,
    response: result.response,
    path,
    // Una consulta directa no usa el modelo ni el prompt.
    model: path === "direct" ? null : config.LLM_MODEL,
    promptVersion: path === "direct" ? null : prompt.version,
    promptFingerprint: path === "direct" ? null : prompt.fingerprint,
    // Las que encontró la búsqueda, de la más parecida a la menos parecida.
    retrievedSections:
      sections
        ?.flatMap(({ document, version, section, found }) => (found ? [{ document, version, section, ...found }] : []))
        .sort((a, b) => a.distance - b.distance) ?? null,
    // Las que se agregaron por ser del mismo documento.
    addedSections:
      sections?.filter(({ found }) => !found).map(({ document, version, section }) => ({ document, version, section })) ?? null,
    citedSections: citations?.cited.map(({ document, version, section }) => ({ document, version, section })) ?? null,
    invalidCitations: citations?.invalid ?? null,
    tools: result.calls,
    emptyRetries: result.emptyRetries,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    largestRequest: result.largestRequest,
    durationMs: result.durationMs,
    error: error === null ? null : errorText(error),
  });
  return { ...result, id, attackDetected };
}
