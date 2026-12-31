// Única puerta al modelo de lenguaje. Si falla, lanza un error: nunca prueba con otro modelo.
import { z } from "zod";
import { config } from "@kora/comun/configuracion";
import type { Herramienta } from "../herramientas/cliente.ts";
import { enviar, exigirModelo } from "./proveedor.ts";

// "parametros" es null si el modelo no escribió un JSON válido.
export type LlamadaPedida = { id: string; nombre: string; parametros: Record<string, unknown> | null };

// Una conversación, igual para cualquier proveedor. Cada uno la traduce a su formato.
export type Turno =
  | { de: "usuario"; texto: string }
  // Lo que contestó en un mensaje anterior de la conversación.
  | { de: "kora"; texto: string }
  // Las herramientas que pidió en un mensaje anterior. No hay "original": se arman con el formato de cada proveedor.
  | { de: "herramientas_anteriores"; llamadas: { id: string; nombre: string; parametros: Record<string, unknown>; texto: string; rechazada: boolean }[] }
  // Una ronda: "original" es el mensaje con el que el modelo pidió las herramientas, y los resultados van en el mismo orden.
  | { de: "herramientas"; original: unknown; resultados: { id: string; texto: string; rechazada: boolean }[] };

export type Pregunta = {
  sistema: string;
  turnos: Turno[];
  herramientas?: Herramienta[];
  // false: ya no puede pedir más herramientas y tiene que contestar.
  puedeLlamar?: boolean;
  // Vacío usa el comportamiento normal del modelo. Kora pasa config.LLM_REASONING y la revisión de ataques, uno fijo.
  razonamiento?: string;
  // Vacía no se manda. Kora pasa config.LLM_TEMPERATURE y la revisión de ataques, una fija.
  temperatura?: number | "";
  // El límite de tiempo del mensaje. El revisor de las evals no lo usa.
  reloj?: AbortSignal;
};

export type Tokens = { tokensEntrada: number | null; tokensSalida: number | null };

export type RespuestaDelModelo = Tokens & {
  texto: string;
  llamadas: LlamadaPedida[];
  original: unknown;
};

export function sumarTokens(total: Tokens, { tokensEntrada, tokensSalida }: Tokens): void {
  if (tokensEntrada !== null) total.tokensEntrada = (total.tokensEntrada ?? 0) + tokensEntrada;
  if (tokensSalida !== null) total.tokensSalida = (total.tokensSalida ?? 0) + tokensSalida;
}

// Se calcula por arriba, porque no hay forma de contar los tokens sin preguntarle al modelo. RESERVA es lo que se deja libre para la respuesta.
const CARACTERES_POR_TOKEN = 3;
const RESERVA = 2048;

export const cabeEnElContexto = ({ sistema, turnos, herramientas }: Pregunta) =>
  JSON.stringify([sistema, turnos, herramientas]).length / CARACTERES_POR_TOKEN + RESERVA <= config.LLM_CONTEXT;

export async function preguntarAlModelo(pregunta: Pregunta): Promise<RespuestaDelModelo> {
  return config.LLM_PROVIDER === "anthropic" ? preguntarAnthropic(pregunta) : preguntarOpenAICompatible(pregunta);
}

const esquemaOpenAI = z.object({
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

type MensajeOpenAI = z.infer<typeof esquemaOpenAI>["choices"][number]["message"];

function turnoOpenAI(turno: Turno): unknown[] {
  if (turno.de === "usuario") return [{ role: "user", content: turno.texto }];
  if (turno.de === "kora") return [{ role: "assistant", content: turno.texto }];
  if (turno.de === "herramientas_anteriores") {
    return turno.llamadas.flatMap(({ id, nombre, parametros, texto }) => [
      { role: "assistant", content: "", tool_calls: [{ id, type: "function", function: { name: nombre, arguments: JSON.stringify(parametros) } }] },
      { role: "tool", tool_call_id: id, content: texto },
    ]);
  }
  // Si el modelo pidió varias herramientas juntas, cada llamada se manda seguida de su resultado.
  // Con todas las llamadas primero y los resultados después, Gemma contestaba vacío casi la mitad de las veces.
  const mensaje = turno.original as MensajeOpenAI;
  return turno.resultados.flatMap(({ id, texto }, i) => [
    { ...(i === 0 ? mensaje : { role: "assistant", content: "" }), tool_calls: [mensaje.tool_calls![i]] },
    { role: "tool", tool_call_id: id, content: texto },
  ]);
}

async function preguntarOpenAICompatible({ sistema, turnos, herramientas = [], puedeLlamar = true, razonamiento, temperatura = "", reloj }: Pregunta) {
  const headers: Record<string, string> = config.LLM_API_KEY
    ? { Authorization: `Bearer ${config.LLM_API_KEY}` }
    : {};
  const datos = await enviar(config.LLM_BASE_URL, "/chat/completions", headers, esquemaOpenAI, {
    model: config.LLM_MODEL,
    messages: [{ role: "system", content: sistema }, ...turnos.flatMap(turnoOpenAI)],
    ...(herramientas.length > 0 && {
      tools: herramientas.map(({ nombre, descripcion, parametros }) => ({
        type: "function",
        function: { name: nombre, description: descripcion, parameters: parametros },
      })),
      tool_choice: puedeLlamar ? "auto" : "none",
    }),
    ...(razonamiento && { reasoning_effort: razonamiento }),
    ...(temperatura !== "" && { temperature: temperatura }),
  }, reloj);
  const { message, finish_reason } = datos.choices[0]!;
  return revisar({
    modelo: datos.model,
    texto: message.content ?? "",
    llamadas: (message.tool_calls ?? []).map((llamada) => ({
      id: llamada.id,
      nombre: llamada.function.name,
      parametros: leerParametros(llamada.function.arguments),
    })),
    original: message,
    completa: finish_reason === "stop" || finish_reason === "tool_calls",
    motivo: finish_reason,
    tokensEntrada: datos.usage?.prompt_tokens ?? null,
    tokensSalida: datos.usage?.completion_tokens ?? null,
  });
}

// OpenAI manda los parámetros como texto. Sin parámetros, puede llegar vacío.
function leerParametros(texto: string): Record<string, unknown> | null {
  try {
    return z.record(z.string(), z.unknown()).parse(JSON.parse(texto || "{}"));
  } catch {
    return null;
  }
}

const esquemaAnthropic = z.object({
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

function turnoAnthropic(turno: Turno): unknown[] {
  if (turno.de === "usuario") return [{ role: "user", content: turno.texto }];
  if (turno.de === "kora") return [{ role: "assistant", content: turno.texto }];
  const esAnterior = turno.de === "herramientas_anteriores";
  const resultados = (esAnterior ? turno.llamadas : turno.resultados).map(({ id, texto, rechazada }) => ({
    type: "tool_result",
    tool_use_id: id,
    content: texto,
    is_error: rechazada,
  }));
  return [
    {
      role: "assistant",
      content: esAnterior ? turno.llamadas.map(({ id, nombre, parametros }) => ({ type: "tool_use", id, name: nombre, input: parametros })) : turno.original,
    },
    { role: "user", content: resultados },
  ];
}

async function preguntarAnthropic({ sistema, turnos, herramientas = [], puedeLlamar = true, temperatura = "", reloj }: Pregunta) {
  const headers = { "x-api-key": config.LLM_API_KEY, "anthropic-version": "2026-10-21" };
  const datos = await enviar(config.LLM_BASE_URL, "/messages", headers, esquemaAnthropic, {
    model: config.LLM_MODEL,
    max_tokens: 16_000, // Obligatorio en esta API.
    system: sistema,
    messages: turnos.flatMap(turnoAnthropic),
    ...(temperatura !== "" && { temperature: temperatura }),
    ...(herramientas.length > 0 && {
      tools: herramientas.map(({ nombre, descripcion, parametros }) => ({
        name: nombre,
        description: descripcion,
        input_schema: parametros,
      })),
      tool_choice: { type: puedeLlamar ? "auto" : "none" },
    }),
  }, reloj);
  return revisar({
    modelo: datos.model,
    texto: datos.content
      .filter((bloque) => bloque.type === "text")
      .map((bloque) => bloque.text ?? "")
      .join(""),
    llamadas: datos.content
      .filter((bloque) => bloque.type === "tool_use")
      .map((bloque) => ({ id: bloque.id ?? "", nombre: bloque.name ?? "", parametros: bloque.input ?? {} })),
    original: datos.content,
    completa: datos.stop_reason === "end_turn" || datos.stop_reason === "tool_use",
    motivo: datos.stop_reason,
    tokensEntrada: datos.usage.input_tokens,
    tokensSalida: datos.usage.output_tokens,
  });
}

// El modelo contestó, pero su respuesta no sirve. No es una falla de conexión ni del proveedor.
export class RespuestaInservible extends Error {}

// Terminó bien, pero sin texto y sin pedir herramientas. Es el único caso que se reintenta. También gastó tokens.
export class RespuestaVacia extends RespuestaInservible {
  override message = "El modelo devolvió una respuesta vacía.";
  tokensEntrada: number | null;
  tokensSalida: number | null;
  constructor({ tokensEntrada, tokensSalida }: Tokens) {
    super();
    this.tokensEntrada = tokensEntrada;
    this.tokensSalida = tokensSalida;
  }
}

type Resultado = RespuestaDelModelo & { modelo: string; completa: boolean; motivo: string | null | undefined };

function revisar({ modelo, completa, motivo, ...respuesta }: Resultado): RespuestaDelModelo {
  exigirModelo(config.LLM_MODEL, modelo);
  if (!completa) throw new RespuestaInservible(`El modelo no terminó su respuesta (motivo: ${motivo ?? "desconocido"}).`);
  if (!respuesta.texto.trim() && respuesta.llamadas.length === 0) throw new RespuestaVacia(respuesta);
  return { ...respuesta, texto: respuesta.texto.trim() };
}
