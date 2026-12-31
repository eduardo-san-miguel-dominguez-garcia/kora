// Las respuestas que se pueden reutilizar. Solo se usan y se guardan en el primer mensaje de una conversación.
import { db } from "@kora/database/connection";
import type { User } from "@kora/database/users";
import { config } from "@kora/common/config";
import { fingerprint } from "@kora/common/fingerprint";
import { isPublic, PERMISSIONS, type Role } from "@kora/permissions";
import type { AgentResult } from "../agent/agent.ts";
import { unbackedIds } from "../agent/identifiers.ts";
import { today, prompt } from "../agent/prompt.ts";
import { searchFingerprint } from "../knowledge/search.ts";
import { readLoadedPoints } from "../knowledge/read-documents.ts";
import { guardrailsFingerprint } from "../guardrails/review.ts";
import { routerFingerprint } from "./fingerprint.ts";
import { normalize } from "./normalize.ts";

export type CachedResponse = { response: string; citations: NonNullable<AgentResult["citations"]> };

// Dos mensajes comparten respuesta solo si coincide todo esto. Los documentos se leen de la base, que es lo que recibe Kora:
// si se cargan otros con el agente encendido, la clave cambia.
export async function cacheKey(role: Role, message: string): Promise<string> {
  return fingerprint(
    JSON.stringify([
      normalize(message),
      role,
      today(),
      config.LLM_PROVIDER,
      config.LLM_BASE_URL,
      config.LLM_MODEL,
      config.LLM_REASONING,
      config.LLM_TEMPERATURE,
      prompt.version,
      prompt.fingerprint,
      searchFingerprint(await readLoadedPoints()),
      PERMISSIONS,
      guardrailsFingerprint(),
      routerFingerprint(),
    ]),
  );
}

export async function readFromCache(key: string): Promise<CachedResponse | null> {
  const { rows } = await db.query<CachedResponse>("SELECT response, citations FROM cache WHERE key = $1", [key]);
  return rows[0] ?? null;
}

// Si dos personas preguntan lo mismo a la vez, se queda la primera respuesta.
export async function saveToCache(key: string, { response, citations }: CachedResponse): Promise<void> {
  await db.query("INSERT INTO cache (key, response, citations) VALUES ($1, $2, $3) ON CONFLICT (key) DO NOTHING", [key, response, JSON.stringify(citations)]);
}

// Devuelve lo que se puede guardar, o null si algo de la respuesta no debe compartirse. Ante la duda, null.
export function getShareable(result: AgentResult, { name }: Pick<User, "name">): CachedResponse | null {
  const { error, attackInMessage, calls, correction, sections, citations, response } = result;
  if (error !== null || attackInMessage !== false || calls.length > 0 || correction) return null;
  if (!response || !sections || !citations || citations.cited.length === 0 || citations.invalid.length > 0) return null;
  if (!sections.every(({ document }) => isPublic(document))) return null;
  return hasPersonalData(response, name) ? null : { response, citations };
}

const RECORD_ID = /(?<![\p{L}\p{N}])(?:ENV|CLI|TIC|REE|RUT|EMP|USR|COR)[\s\-\u2010-\u2015\u2212]?\d/iu;
// Siete dígitos o más, aunque vengan separados. También atrapa una fecha como 2026-12-31: ante la duda, no se guarda.
const PHONE = /\d(?:[\s.()\-\u2010-\u2015]{0,2}\d){6,}/u;

export const hasPersonalData = (text: string, name: string) =>
  /[@•]/.test(text) || RECORD_ID.test(text) || unbackedIds(text, []).length > 0 || PHONE.test(text) || mentions(name, text);

// El nombre de pila cuenta siempre. Un apellido, solo con mayúscula: "Ejemplo" es de Ana Ejemplo, pero "por ejemplo" no.
function mentions(name: string, text: string): boolean {
  const withoutAccents = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "");
  const words: string[] = withoutAccents(text).match(/[\p{L}\p{N}]+/gu) ?? [];
  const [firstName = "", ...surnames] = withoutAccents(name).split(/\s+/);
  return (
    words.some((word) => word.toLowerCase() === firstName.toLowerCase()) ||
    surnames.some((surname) => words.some((word) => word === surname || word === surname.toUpperCase()))
  );
}
