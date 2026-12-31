// Decide cómo se contesta cada mensaje: con una respuesta guardada, con una consulta directa o con el modelo, en ese orden.
import type { Email } from "@kora/database/emails";
import type { User } from "@kora/database/users";
import { config } from "@kora/common/config";
import { emptyResult, respond, type AgentResult } from "../agent/agent.ts";
import { ConversationExhausted, startTimer } from "../agent/limits.ts";
import { runsLocally } from "../models/provider.ts";
import { readHistory, readUsage } from "../records/conversations.ts";
import { cacheKey, saveToCache, readFromCache, getShareable } from "./cache.ts";
import { findQuery, runDirectQuery } from "./direct-query.ts";

// null: no se tomó ninguno, porque la conversación llegó a su límite.
export type Path = "cache" | "direct" | "model";
export type RouterResult = AgentResult & { path: Path | null };

export async function answer(user: User, message: string, email: Email | null, conversationId: string): Promise<RouterResult> {
  const start = performance.now();
  const timer = startTimer();
  const finish = (path: Path | null, result: AgentResult) => ({ ...result, path, durationMs: Math.round(performance.now() - start) });

  const { messages, tokens } = await readUsage(conversationId);
  // Un mensaje con correo siempre va al modelo.
  const key = !email && messages === 0 ? await cacheKey(user.role, message) : null;
  const cached = key && (await readFromCache(key));
  if (cached) return finish("cache", { ...emptyResult(), ...cached });

  const query = email ? undefined : findQuery(user.role, message);
  if (query) return finish("direct", await runDirectQuery(user, query, timer));

  // Con el modelo en esta computadora, los tokens no cuestan.
  if (!runsLocally(config.LLM_BASE_URL) && tokens >= config.LIMIT_TOKENS) {
    return finish(null, { ...emptyResult(), error: new ConversationExhausted() });
  }

  const result = finish("model", await respond(user, message, email, await readHistory(conversationId), timer));
  const shareable = key && getShareable(result, user);
  // Si mientras tanto cambió el día o un documento, no se sabe con cuál contestó Kora.
  if (shareable && key === (await cacheKey(user.role, message))) await saveToCache(key, shareable);
  return result;
}
