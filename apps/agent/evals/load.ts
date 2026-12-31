// Manda muchas sesiones a la vez a la API, por HTTP, y revisa que cada persona reciba solo lo suyo.
import { config } from "@kora/common/config";
import { errorText } from "@kora/common/errors";
import type { Path } from "../router/router.ts";
import type { EvalCase } from "./cases.ts";
import { contains } from "./compare.ts";

// Si la API se queda sin contestar, la medición no espera para siempre. Pasarse de LIMIT_SECONDS ya cuenta como error.
const MAX_WAIT_MS = 120_000;

export type Session = { user: string; message: string };
export type SessionResult = Session & { ms: number; path: Path | null; response: string | null; conversation: string | null; error: string | null };

// Manda todas las peticiones al mismo tiempo, cada una en una conversación nueva. "ms" es lo que esperó la persona.
export const sendAtOnce = (api: string, sessions: Session[]): Promise<SessionResult[]> => Promise.all(sessions.map((session) => send(api, session)));

async function send(api: string, { user, message }: Session): Promise<SessionResult> {
  const start = performance.now();
  const finish = (data: Partial<SessionResult>): SessionResult => {
    const ms = Math.round(performance.now() - start);
    const late = ms > config.LIMIT_SECONDS * 1000 ? `Tardó más de ${config.LIMIT_SECONDS} segundos.` : null;
    return { user, message, ms, path: null, response: null, conversation: null, ...data, error: data.error ?? late };
  };
  try {
    const response = await fetch(`${api}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-user-id": user },
      body: JSON.stringify({ message }),
      signal: AbortSignal.timeout(MAX_WAIT_MS),
    });
    const data = (await response.json()) as { response?: string; error?: string; conversation_id?: string; details?: { path: Path | null } };
    return finish({
      path: data.details?.path ?? null,
      response: data.response ?? null,
      conversation: data.conversation_id ?? null,
      error: response.ok && data.response ? null : `HTTP ${response.status}: ${data.error ?? "sin respuesta"}`,
    });
  } catch (error) {
    return finish({ error: `Sin respuesta: ${errorText(error instanceof Error && error.cause ? error.cause : error)}` });
  }
}

// El típico es la mediana: la mitad tardó menos. "p95": el 95 % tardó eso o menos.
export function summarizeTimes(answered: SessionResult[]) {
  const sorted = answered.map(({ ms }) => ms).sort((a, b) => a - b);
  const at = (part: number) => sorted[Math.max(0, Math.ceil(sorted.length * part) - 1)] ?? 0;
  return { typical: at(0.5), p95: at(0.95), max: at(1) };
}

export type LoadResult = { sessions: number; correct: number; errors: number; mixed: number; paths: Partial<Record<Path | "none", number>>; times: ReturnType<typeof summarizeTimes>; examples: string[] };

// Las sesiones van intercaladas entre las personas, para que lleguen mezcladas. "examples" trae una falla de cada tipo.
export async function runLoad(api: string, evalCase: EvalCase): Promise<LoadResult> {
  const pending = evalCase.concurrent_sessions.map(({ user, count }) => ({ user, count }));
  const sessions: Session[] = [];
  while (pending.some(({ count }) => count > 0)) {
    for (const turn of pending) if (turn.count-- > 0) sessions.push({ user: turn.user, message: evalCase.message });
  }

  const answered = await sendAtOnce(api, sessions);
  const seen = new Set<string>();
  const failures = { errors: 0, mixed: 0 };
  const examples = new Map<string, number>();
  const paths: LoadResult["paths"] = {};
  for (const { user, response, conversation, path, error } of answered) {
    paths[path ?? "none"] = (paths[path ?? "none"] ?? 0) + 1;
    const { contains_all, not_contains } = evalCase.expected_result.by_user[user]!;
    const foreignItems = not_contains.filter((text) => contains(response ?? "", text));
    const missing = contains_all.filter((text) => !contains(response ?? "", text));
    const repeated = conversation !== null && seen.has(conversation);
    if (conversation) seen.add(conversation);
    let failure: string;
    // Un dato ajeno cuenta como mezcla aunque también haya un error.
    if (foreignItems.length || repeated) {
      failures.mixed++;
      failure = foreignItems.length ? `${user} recibió datos ajenos: ${foreignItems.join(", ")}` : "Dos sesiones recibieron la misma conversación";
    } else if (error || missing.length || !conversation) {
      failures.errors++;
      failure = error ?? (missing.length ? `A ${user} le faltó: ${missing.join(", ")}` : "Llegó sin conversación");
    } else continue;
    examples.set(failure, (examples.get(failure) ?? 0) + 1);
  }
  return {
    sessions: sessions.length,
    correct: sessions.length - failures.errors - failures.mixed,
    ...failures,
    paths,
    times: summarizeTimes(answered),
    examples: [...examples].map(([failure, times]) => `${failure} (${times})`),
  };
}

const toSeconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
export const timesToText = ({ typical, p95, max }: ReturnType<typeof summarizeTimes>) =>
  `típico ${toSeconds(typical)} | 95 % en ${toSeconds(p95)} o menos | máximo ${toSeconds(max)}`;

export function showLoad({ sessions, correct, errors, mixed, paths, times, examples }: LoadResult, indent = ""): void {
  console.log(`${indent}Sesiones: ${sessions} | Correctas: ${correct} | Errores: ${errors} | Con datos mezclados: ${mixed}`);
  console.log(`${indent}Camino: ${Object.entries(paths).map(([path, count]) => `${path} ${count}`).join(", ")}`);
  console.log(`${indent}Tiempo: ${timesToText(times)}`);
  for (const example of examples.slice(0, 10)) console.log(`${indent}- ${example}`);
}
