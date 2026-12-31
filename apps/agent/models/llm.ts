// Única puerta al modelo de lenguaje. Si falla, lanza un error: nunca prueba con otro modelo.
import { z } from "zod";
import { config } from "@kora/common/config";
import type { Tool } from "../tools/client.ts";
import { send, requireModel } from "./provider.ts";

// "parameters" es null si el modelo no escribió un JSON válido.
export type RequestedCall = { id: string; name: string; parameters: Record<string, unknown> | null };

// Una conversación, igual para cualquier proveedor. Cada uno la traduce a su formato.
export type Turn =
  | { from: "user"; text: string }
  // Lo que contestó en un mensaje anterior de la conversación.
  | { from: "kora"; text: string }
  // Las herramientas que pidió en un mensaje anterior. No hay "original": se arman con el formato de cada proveedor.
  | { from: "previous_tools"; calls: { id: string; name: string; parameters: Record<string, unknown>; text: string; rejected: boolean }[] }
  // Una ronda: "original" es el mensaje con el que el modelo pidió las herramientas, y los resultados van en el mismo orden.
  | { from: "tools"; original: unknown; results: { id: string; text: string; rejected: boolean }[] };

export type ModelQuestion = {
  system: string;
  turns: Turn[];
  tools?: Tool[];
  // false: ya no puede pedir más herramientas y tiene que contestar.
  canCall?: boolean;
  // Vacío usa el comportamiento normal del modelo. Kora pasa config.LLM_REASONING y la revisión de ataques, uno fijo.
  reasoning?: string;
  // Vacía no se manda. Kora pasa config.LLM_TEMPERATURE y la revisión de ataques, una fija.
  temperature?: number | "";
  // El límite de tiempo del mensaje. El revisor de las evals no lo usa.
  timer?: AbortSignal;
};

export type Tokens = { inputTokens: number | null; outputTokens: number | null };

export type ModelResponse = Tokens & {
  text: string;
  calls: RequestedCall[];
  original: unknown;
};

export function addTokens(total: Tokens, { inputTokens, outputTokens }: Tokens): void {
  if (inputTokens !== null) total.inputTokens = (total.inputTokens ?? 0) + inputTokens;
  if (outputTokens !== null) total.outputTokens = (total.outputTokens ?? 0) + outputTokens;
}

// Se calcula por arriba, porque no hay forma de contar los tokens sin preguntarle al modelo. RESERVE es lo que se deja libre para la respuesta.
const CHARACTERS_PER_TOKEN = 3;
const RESERVE = 2048;

export const fitsInContext = ({ system, turns, tools }: ModelQuestion) =>
  JSON.stringify([system, turns, tools]).length / CHARACTERS_PER_TOKEN + RESERVE <= config.LLM_CONTEXT;

export async function askModel(question: ModelQuestion): Promise<ModelResponse> {
  return config.LLM_PROVIDER === "anthropic" ? askAnthropic(question) : askOpenAICompatible(question);
}

const openAISchema = z.object({
  model: z.string(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.looseObject({
          content: z.string().nullish(),
          tool_calls: z
            .array(z.looseObject({ id: z.string(), function: z.looseObject({ name: z.string(), arguments: z.string() }) }))
            .nullish(),
        }),
      }),
    )
    .min(1),
  usage: z.object({ prompt_tokens: z.number(), completion_tokens: z.number() }).nullish(),
});

type OpenAIMessage = z.infer<typeof openAISchema>["choices"][number]["message"];

function openAITurn(turn: Turn): unknown[] {
  if (turn.from === "user") return [{ role: "user", content: turn.text }];
  if (turn.from === "kora") return [{ role: "assistant", content: turn.text }];
  if (turn.from === "previous_tools") {
    return turn.calls.flatMap(({ id, name, parameters, text }) => [
      { role: "assistant", content: "", tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(parameters) } }] },
      { role: "tool", tool_call_id: id, content: text },
    ]);
  }
  // Si el modelo pidió varias herramientas juntas, cada llamada se manda seguida de su resultado.
  // Con todas las llamadas primero y los resultados después, Gemma contestaba vacío casi la mitad de las veces.
  const message = turn.original as OpenAIMessage;
  return turn.results.flatMap(({ id, text }, i) => [
    { ...(i === 0 ? message : { role: "assistant", content: "" }), tool_calls: [message.tool_calls![i]] },
    { role: "tool", tool_call_id: id, content: text },
  ]);
}

async function askOpenAICompatible({ system, turns, tools = [], canCall = true, reasoning, temperature = "", timer }: ModelQuestion) {
  const headers: Record<string, string> = config.LLM_API_KEY
    ? { Authorization: `Bearer ${config.LLM_API_KEY}` }
    : {};
  const data = await send(config.LLM_BASE_URL, "/chat/completions", headers, openAISchema, {
    model: config.LLM_MODEL,
    messages: [{ role: "system", content: system }, ...turns.flatMap(openAITurn)],
    ...(tools.length > 0 && {
      tools: tools.map(({ name, description, parameters }) => ({
        type: "function",
        function: { name, description: description, parameters: parameters },
      })),
      tool_choice: canCall ? "auto" : "none",
    }),
    ...(reasoning && { reasoning_effort: reasoning }),
    ...(temperature !== "" && { temperature: temperature }),
  }, timer);
  const { message, finish_reason } = data.choices[0]!;
  return check({
    model: data.model,
    text: message.content ?? "",
    calls: (message.tool_calls ?? []).map((call) => ({
      id: call.id,
      name: call.function.name,
      parameters: readParameters(call.function.arguments),
    })),
    original: message,
    complete: finish_reason === "stop" || finish_reason === "tool_calls",
    reason: finish_reason,
    inputTokens: data.usage?.prompt_tokens ?? null,
    outputTokens: data.usage?.completion_tokens ?? null,
  });
}

// OpenAI manda los parámetros como texto. Sin parámetros, puede llegar vacío.
function readParameters(text: string): Record<string, unknown> | null {
  try {
    return z.record(z.string(), z.unknown()).parse(JSON.parse(text || "{}"));
  } catch {
    return null;
  }
}

const anthropicSchema = z.object({
  model: z.string(),
  stop_reason: z.string().nullish(),
  content: z.array(
    z.looseObject({
      type: z.string(),
      text: z.string().optional(),
      id: z.string().optional(),
      name: z.string().optional(),
      input: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
  usage: z.object({ input_tokens: z.number(), output_tokens: z.number() }),
});

function anthropicTurn(turn: Turn): unknown[] {
  if (turn.from === "user") return [{ role: "user", content: turn.text }];
  if (turn.from === "kora") return [{ role: "assistant", content: turn.text }];
  const isPrevious = turn.from === "previous_tools";
  const results = (isPrevious ? turn.calls : turn.results).map(({ id, text, rejected }) => ({
    type: "tool_result",
    tool_use_id: id,
    content: text,
    is_error: rejected,
  }));
  return [
    {
      role: "assistant",
      content: isPrevious ? turn.calls.map(({ id, name, parameters }) => ({ type: "tool_use", id, name, input: parameters })) : turn.original,
    },
    { role: "user", content: results },
  ];
}

async function askAnthropic({ system, turns, tools = [], canCall = true, temperature = "", timer }: ModelQuestion) {
  const headers = { "x-api-key": config.LLM_API_KEY, "anthropic-version": "2026-10-21" };
  const data = await send(config.LLM_BASE_URL, "/messages", headers, anthropicSchema, {
    model: config.LLM_MODEL,
    max_tokens: 16_000, // Obligatorio en esta API.
    system: system,
    messages: turns.flatMap(anthropicTurn),
    ...(temperature !== "" && { temperature: temperature }),
    ...(tools.length > 0 && {
      tools: tools.map(({ name, description, parameters }) => ({
        name,
        description: description,
        input_schema: parameters,
      })),
      tool_choice: { type: canCall ? "auto" : "none" },
    }),
  }, timer);
  return check({
    model: data.model,
    text: data.content
      .filter((block) => block.type === "text")
      .map((block) => block.text ?? "")
      .join(""),
    calls: data.content
      .filter((block) => block.type === "tool_use")
      .map((block) => ({ id: block.id ?? "", name: block.name ?? "", parameters: block.input ?? {} })),
    original: data.content,
    complete: data.stop_reason === "end_turn" || data.stop_reason === "tool_use",
    reason: data.stop_reason,
    inputTokens: data.usage.input_tokens,
    outputTokens: data.usage.output_tokens,
  });
}

// El modelo contestó, pero su respuesta no sirve. No es una falla de conexión ni del proveedor.
export class UnusableResponse extends Error {}

// Terminó bien, pero sin texto y sin pedir herramientas. Es el único caso que se reintenta. También gastó tokens.
export class EmptyResponse extends UnusableResponse {
  override message = "El modelo devolvió una respuesta vacía.";
  inputTokens: number | null;
  outputTokens: number | null;
  constructor({ inputTokens, outputTokens }: Tokens) {
    super();
    this.inputTokens = inputTokens;
    this.outputTokens = outputTokens;
  }
}

type Result = ModelResponse & { model: string; complete: boolean; reason: string | null | undefined };

function check({ model, complete, reason, ...response }: Result): ModelResponse {
  requireModel(config.LLM_MODEL, model);
  if (!complete) throw new UnusableResponse(`El modelo no terminó su respuesta (motivo: ${reason ?? "desconocido"}).`);
  if (!response.text.trim() && response.calls.length === 0) throw new EmptyResponse(response);
  return { ...response, text: response.text.trim() };
}
