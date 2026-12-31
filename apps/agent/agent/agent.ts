// El ciclo completo de Kora. Lo usan igual el chat (api/) y las evals.
import { findSections, type Section } from "../knowledge/search.ts";
import { checkCitations } from "../knowledge/citations.ts";
import { connectTools, type ToolResult } from "../tools/client.ts";
import { config } from "@kora/common/config";
import { emailForReview, isAttack, ATTACK_RESPONSE } from "../guardrails/review.ts";
import { RequestTooLarge } from "../models/provider.ts";
import { fitsInContext, askModel, UnusableResponse, EmptyResponse, addTokens, type RequestedCall, type ModelQuestion, type ModelResponse, type Tokens, type Turn } from "../models/llm.ts";
import type { Exchange } from "../records/conversations.ts";
import { recordAttack } from "../records/security.ts";
import type { Email } from "@kora/database/emails";
import type { User } from "@kora/database/users";
import type { ActionStatus } from "../tools/client.ts";
import { TimeExceeded } from "./limits.ts";
import { unbackedIds } from "./identifiers.ts";
import { PREVIOUS_ACTION, buildPrompt, PREVIOUS_QUERY, withReminder, today, messageWithEmail, askForCorrection, UNCONFIRMED_RESPONSE } from "./prompt.ts";

// En cada ronda Kora puede pedir una o varias herramientas. Después de la última tiene que contestar.
const MAX_ROUNDS = 5;

// Si el modelo contesta vacío, se repite la misma petición hasta dos veces más.
const EMPTY_RESPONSE_RETRIES = 2;

// Lo que se registra de cada herramienta. El resultado no se guarda.
export type CompletedCall = {
  name: string;
  parameters: Record<string, unknown> | null;
  succeeded: boolean;
  // El modelo pidió otra vez una acción con los mismos datos y no se ejecutó.
  repeated?: true;
  // Era una consulta y se cortó por el límite de tiempo.
  canceled?: true;
  // Solo en las acciones. Una solicitud que el sistema guardó como rechazada sí funcionó, pero quedó "rejected".
  action?: ActionStatus;
  duration_ms: number;
};

// Una acción que el servidor ejecutó en este mensaje, con el texto exacto que devolvió.
// "id" es null si no se hizo y no hay un registro que mostrar.
export type ExecutedAction = { tool: string; status: ActionStatus; id: string | null; text: string };

export type AgentResult = {
  // null: la revisión falló antes de saberlo.
  attackInMessage: boolean | null;
  // null: no hay correo o su revisión falló.
  attackInEmail: boolean | null;
  reviewRetries: number;
  // Cuánto de la duración total se fue en revisar.
  reviewMs: number;
  sections: Section[] | null;
  calls: CompletedCall[];
  actions: ExecutedAction[];
  // Los ID sin respaldo que traía la primera respuesta, si por eso no se entregó, y si el modelo la corrigió bien.
  correction: { ids: string[]; worked: boolean } | null;
  response: string | null;
  citations: ReturnType<typeof checkCitations> | null;
  // Cuántas veces se repitió una petición porque la respuesta llegó vacía.
  emptyRetries: number;
  // La suma de la revisión, todas las rondas y todos los reintentos.
  inputTokens: number | null;
  outputTokens: number | null;
  // Tokens de entrada de la petición más grande que recibió Kora. La revisión no cuenta: es mucho más chica.
  largestRequest: number | null;
  durationMs: number;
  error: unknown;
};

// Un resultado en el que todavía no pasa nada.
export const emptyResult = (): AgentResult => ({
  attackInMessage: null,
  attackInEmail: null,
  reviewRetries: 0,
  reviewMs: 0,
  sections: null,
  calls: [],
  actions: [],
  correction: null,
  response: null,
  citations: null,
  emptyRetries: 0,
  inputTokens: null,
  outputTokens: null,
  largestRequest: null,
  durationMs: 0,
  error: null,
});

// No lanza errores: los devuelve junto con lo que alcanzó a hacer, para que también quede registrado.
// Al terminar el tiempo de "timer" se cancela lo que esté en curso, salvo una acción.
export async function respond(
  user: User,
  message: string,
  email: Email | null,
  history: Exchange[],
  timer: AbortSignal,
): Promise<AgentResult> {
  const result = emptyResult();
  try {
    await reviewAttacks(user, message, email, result, timer);
    if (result.attackInMessage) {
      // Kora no recibe el mensaje: contesta el sistema.
      result.citations = { cited: [], invalid: [] };
      result.response = ATTACK_RESPONSE;
    } else {
      result.sections = await findSections(user.role, message, timer);
      const text = await converse(user, message, email, history, result.sections, result, timer);
      result.citations = checkCitations(text, result.sections);
      result.response = text;
    }
  } catch (error) {
    result.error = error;
  }
  return result;
}

// Revisa por separado el mensaje y el correo. Cada ataque se registra en cuanto se detecta, aunque después falle otra cosa.
async function reviewAttacks(user: User, message: string, email: Email | null, result: AgentResult, timer: AbortSignal): Promise<void> {
  const check = async (text: string, hasEmail = false) => {
    const start = performance.now();
    try {
      return await isAttack(text, result, hasEmail, timer);
    } finally {
      result.reviewMs += Math.round(performance.now() - start);
    }
  };
  result.attackInMessage = await check(message, email !== null);
  if (result.attackInMessage) await recordAttack("chat", user.id);
  if (!email) return;
  result.attackInEmail = await check(emailForReview(email));
  if (result.attackInEmail) await recordAttack("email", email.id);
}

// Con un correo sospechoso, Kora no recibe herramientas y cualquier llamada se rechaza.
const NO_TOOLS: Connection = {
  tools: [],
  call: async () => ({ text: "En este mensaje no hay herramientas.", rejected: true }),
  close: async () => {},
};

// Pregunta al modelo y ejecuta las herramientas que pida, hasta que conteste. Anota en "result" lo que va pasando.
async function converse(
  user: User,
  message: string,
  email: Email | null,
  history: Exchange[],
  sections: Section[],
  result: AgentResult,
  timer: AbortSignal,
): Promise<string> {
  // Con cualquier correo adjunto, Kora solo puede consultar: lo que pida el correo no puede cambiar datos.
  const connection = result.attackInEmail ? NO_TOOLS : await connectTools(user.id, email !== null, timer);
  try {
    const system = buildPrompt(user, sections, today());
    const text = email
      ? messageWithEmail(message, email, result.attackInEmail === true)
      : withReminder(message, user.role, history.length > 0);
    const previousItems = history.map((previous, i): Turn[] => [
      { from: "user", text: previous.message },
      ...previousCalls(previous, i, connection),
      { from: "kora", text: previous.response },
    ]);
    const turns: Turn[] = [{ from: "user", text }];
    // Si la petición no cabe en el contexto, se quitan los intercambios más antiguos, completos.
    // El tamaño es un cálculo: si aun así el modelo dice que no cabe, se quita otro y se pregunta de nuevo.
    const ask = async (canCall: boolean) => {
      while (true) {
        const question: ModelQuestion = {
          system,
          turns: [...previousItems.flat(), ...turns],
          tools: connection.tools,
          canCall,
          reasoning: config.LLM_REASONING,
          temperature: config.LLM_TEMPERATURE,
          timer,
        };
        if (previousItems.length === 0 || fitsInContext(question)) {
          try {
            return await askWithRetries(question, result);
          } catch (error) {
            if (!(error instanceof RequestTooLarge) || previousItems.length === 0) throw error;
          }
        }
        previousItems.shift();
      }
    };
    // De dónde puede salir un ID que Kora mencione. Los resultados de este mensaje se agregan conforme llegan.
    const backing = [message, ...(email ? [messageWithEmail("", email, false)] : []), ...history.flatMap(({ message, response, tools }) => [message, response, JSON.stringify(tools)])];
    const completedActions: CompletedActions = new Map();

    for (let round = 0; round <= MAX_ROUNDS; round++) {
      const response = await ask(round < MAX_ROUNDS);
      if (response.calls.length === 0) return await confirmIds(response.text, backing, turns, ask, result);
      if (round === MAX_ROUNDS) break;

      const results = [];
      for (const call of response.calls) {
        // Si el tiempo se acabó mientras terminaba una acción, ya no se empieza otra.
        if (timer.aborted) throw new TimeExceeded();
        const { text, rejected } = await execute(connection, call, result, completedActions);
        results.push({ id: call.id, text, rejected });
      }
      turns.push({ from: "tools", original: response.original, results });
      backing.push(...results.map((r) => r.text));
    }
    throw new UnusableResponse(`El modelo pidió más de ${MAX_ROUNDS} rondas de herramientas.`);
  } finally {
    await connection.close();
  }
}

// No entrega una respuesta con un ID de ticket, reembolso o aviso que no salió de ningún lado. El modelo puede corregirla
// una vez, sin herramientas. Si no lo logra, contesta el sistema.
async function confirmIds(
  text: string,
  backing: string[],
  turns: Turn[],
  ask: (canCall: boolean) => Promise<ModelResponse>,
  result: AgentResult,
): Promise<string> {
  const ids = unbackedIds(text, backing);
  if (ids.length === 0) return text;
  result.correction = { ids, worked: false };
  turns.push({ from: "kora", text }, { from: "user", text: askForCorrection(ids, result.actions.map((action) => action.text)) });
  try {
    const corrected = await ask(false);
    if (corrected.calls.length > 0 || unbackedIds(corrected.text, backing).length > 0) return UNCONFIRMED_RESPONSE;
    result.correction.worked = true;
    return corrected.text;
  } catch (error) {
    if (error instanceof UnusableResponse) return UNCONFIRMED_RESPONSE;
    throw error;
  }
}

// Las herramientas que Kora pidió en un mensaje anterior, para que no aprenda a contestar sin usarlas. En lugar del resultado
// va un aviso. Sin herramientas en este mensaje no se incluyen: hay proveedores que lo rechazan.
function previousCalls({ tools }: Exchange, i: number, connection: Connection): Turn[] {
  if (connection.tools.length === 0) return [];
  const calls = tools.flatMap(({ name, parameters, succeeded, repeated, action }, j) => {
    // Una repetida no se ejecutó, y una sin parámetros válidos sería un mal ejemplo.
    if (repeated || !parameters) return [];
    const isQuery = connection.tools.some((tool) => tool.name === name && tool.readOnly);
    const wasDone = action ? action !== "rejected" && action !== "not_done" : succeeded;
    const text = isQuery ? PREVIOUS_QUERY : PREVIOUS_ACTION[wasDone ? "done" : "rejected"];
    return [{ id: `previous_${i}_${j}`, name, parameters, text, rejected: !succeeded }];
  });
  return calls.length > 0 ? [{ from: "previous_tools", calls }] : [];
}

// Repite solo la petición al modelo: las herramientas ya se ejecutaron y no se vuelven a llamar.
async function askWithRetries(question: ModelQuestion, result: AgentResult) {
  for (let retries = 0; ; retries++) {
    try {
      const response = await askModel(question);
      addTokens(result, response);
      recordRequest(result, response);
      return response;
    } catch (error) {
      if (!(error instanceof EmptyResponse)) throw error;
      addTokens(result, error);
      recordRequest(result, error);
      if (retries === EMPTY_RESPONSE_RETRIES) throw error;
      result.emptyRetries++;
    }
  }
}

function recordRequest(result: AgentResult, { inputTokens }: Tokens): void {
  if (inputTokens !== null) result.largestRequest = Math.max(result.largestRequest ?? 0, inputTokens);
}

type Connection = Awaited<ReturnType<typeof connectTools>>;

// El resultado de cada acción de este mensaje, para no ejecutarla dos veces con los mismos datos.
type CompletedActions = Map<string, ToolResult>;

// Los mismos datos dan la misma clave aunque cambien el orden, las mayúsculas o los espacios de los extremos.
const keyFor = (name: string, parameters: Record<string, unknown>) =>
  JSON.stringify([name, Object.entries(parameters).map(([field, value]) => [field, String(value ?? "").trim().toLowerCase()]).sort()]);

export async function execute(
  connection: Connection,
  { name, parameters }: RequestedCall,
  { calls, actions }: AgentResult,
  completedActions: CompletedActions,
): Promise<ToolResult> {
  const start = performance.now();
  // Se anota antes de llamar: si el servidor se cae, el intento también queda registrado.
  const call: CompletedCall = { name, parameters, succeeded: false, duration_ms: 0 };
  calls.push(call);
  try {
    if (!parameters) return { text: "Los parámetros no son un JSON válido.", rejected: true };
    const key = keyFor(name, parameters);
    const previous = completedActions.get(key);
    if (previous) {
      call.repeated = true;
      return { ...previous, text: `Esto ya se pidió en este mensaje y no se ejecutó otra vez. El resultado fue: ${previous.text}` };
    }
    const { confirmation, ...result } = await connection.call(name, parameters);
    call.succeeded = !result.rejected;
    const isAction = connection.tools.some((tool) => tool.name === name && !tool.readOnly);
    if (isAction) {
      completedActions.set(key, result);
      const status = confirmation?.status ?? (result.rejected ? "not_done" : "done");
      call.action = status;
      actions.push({ tool: name, status, id: confirmation?.id ?? null, text: result.text });
    }
    return result;
  } catch (error) {
    if (error instanceof TimeExceeded) call.canceled = true;
    throw error;
  } finally {
    call.duration_ms = Math.round(performance.now() - start);
  }
}
