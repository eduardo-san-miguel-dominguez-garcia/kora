// Lo común a cualquier proveedor de modelos: enviar la petición y revisar quién respondió.
import type { z } from "zod";
import { errorText } from "@kora/common/errors";
import { TimeExceeded } from "../agent/limits.ts";

const TIMEOUT_MS = 180_000;

// La petición no cabe en el contexto del modelo. Así lo dicen LM Studio, OpenAI y Anthropic.
export class RequestTooLarge extends Error {}
const DOES_NOT_FIT = /exceed_context_size|exceeds the available context|context_length_exceeded|maximum context length|prompt is too long/i;

export const runsLocally = (url: string) => ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);

// "timer" es el límite de tiempo del mensaje. Al cumplirse, la petición se cancela.
export async function send<T>(
  baseUrl: string,
  path: string,
  headers: Record<string, string>,
  schema: z.ZodType<T>,
  body: object,
  timer?: AbortSignal,
): Promise<T> {
  const own = AbortSignal.timeout(TIMEOUT_MS);
  const url = baseUrl.replace(/\/+$/, "") + path;
  let response: Response;
  let text: string;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: timer ? AbortSignal.any([timer, own]) : own,
    });
    text = await response.text();
  } catch (error) {
    if (timer?.aborted) throw new TimeExceeded();
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(`El modelo no respondió en ${TIMEOUT_MS / 1000} segundos.`);
    }
    const cause = error instanceof Error && error.cause ? error.cause : error;
    throw new Error(`No se pudo conectar con el modelo en ${url} (${errorText(cause)}).`);
  }
  if (!response.ok) {
    const message = `El proveedor del modelo respondió HTTP ${response.status}: ${text.slice(0, 500)}`;
    throw DOES_NOT_FIT.test(text) ? new RequestTooLarge(message) : new Error(message);
  }
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    throw new Error(`El proveedor del modelo respondió con un formato inesperado: ${text.slice(0, 500)}`);
  }
}

// LM Studio puede contestar con otro modelo cargado si no encuentra el que se le pidió.
export function requireModel(requested: string, respondedWith: string): void {
  // Los proveedores de paga pueden agregar la fecha: "modelo" responde como "modelo-2026-01-31".
  const withDate = respondedWith.startsWith(`${requested}-`) && /^[\d-]+$/.test(respondedWith.slice(requested.length));
  if (respondedWith !== requested && !withDate) {
    throw new Error(`Se pidió el modelo "${requested}", pero respondió "${respondedWith}". No se usa esa respuesta.`);
  }
}
