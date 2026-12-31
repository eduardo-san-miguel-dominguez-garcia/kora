// Un modelo falso para probar a Kora sin LM Studio: contesta lo que diga el guion y guarda lo que recibió.
// Debe ser el primer import del archivo que lo use: cambia la configuración antes de que alguien la lea.
import "@kora/common/environment";
import { createServer, type RequestListener } from "node:http";
import { DIMENSIONS } from "@kora/database/vectors";

const PORT = 4003;
const MODEL = "fake-model";
Object.assign(process.env, {
  LLM_PROVIDER: "openai_compatible",
  LLM_BASE_URL: `http://127.0.0.1:${PORT}/v1`,
  LLM_MODEL: MODEL,
  LLM_API_KEY: "",
  LLM_CONTEXT: "16384",
  EMBED_BASE_URL: `http://127.0.0.1:${PORT}/v1`,
});

type Message = { role: string; content: string; tool_calls?: { id: string; function: { name: string; arguments: string } }[]; tool_call_id?: string };
export type ModelRequest = { messages: Message[]; tool_choice?: string };

// Un texto, las herramientas que pide en una ronda, un error HTTP o un texto que tarda en llegar.
export type Step = string | { calls: [name: string, parameters: object][] } | { http: number; body: string } | { delay_ms: number; text: string };

let script: Step[] = [];
let requests: ModelRequest[] = [];
// Cuántas veces se revisó un ataque, y cuántas peticiones cortó Kora antes de recibir la respuesta.
let reviews = 0;
let canceled = 0;

// La revisión de ataques va aparte: solo dice que sí cuando el texto trae esta marca.
export const ATTACK_MARKER = "ATAQUE-DE-PRUEBA";

// Lo que contestará Kora de aquí en adelante.
export function startScript(steps: Step[]): void {
  script = [...steps];
  requests = [];
  reviews = 0;
  canceled = 0;
}
export const getReceived = () => ({ requests, reviews, canceled, unusedSteps: script.length });

async function answer(request: ModelRequest): Promise<{ http: number; body: string }> {
  const isReview = request.messages[0]!.content.startsWith("Eres el filtro de seguridad");
  if (isReview) reviews++;
  else requests.push(request);
  const next: Step = isReview ? (request.messages.at(-1)!.content.includes(ATTACK_MARKER) ? "sí" : "no") : (script.shift() ?? { http: 500, body: "El guion se terminó." });
  if (typeof next === "object" && "http" in next) return next;
  const delayed = typeof next === "object" && "delay_ms" in next;
  if (delayed) await new Promise((resolve) => setTimeout(resolve, next.delay_ms));
  const step = delayed ? next.text : next;
  const asksForTools = typeof step === "object";
  const message = {
    role: "assistant",
    content: asksForTools ? "" : step,
    ...(asksForTools && {
      tool_calls: step.calls.map(([name, parameters], i) => ({
        id: `call_${requests.length}_${i}`,
        type: "function",
        function: { name, arguments: JSON.stringify(parameters) },
      })),
    }),
  };
  return {
    http: 200,
    body: JSON.stringify({
      model: MODEL,
      choices: [{ finish_reason: asksForTools ? "tool_calls" : "stop", message }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }),
  };
}

// El vector solo depende del largo del texto: basta para que la búsqueda funcione.
const vectors = ({ model, input }: { model: string; input: string[] }) => ({
  model,
  data: input.map((text, index) => ({ index, embedding: Array.from({ length: DIMENSIONS }, (_, i) => (i === 0 ? 1 : i === 1 ? text.length / 100 : 0)) })),
});

const handleMessage: RequestListener = async (req, res) => {
  res.once("close", () => {
    if (!res.writableEnded) canceled++;
  });
  let text = "";
  for await (const part of req) text += part;
  const body = JSON.parse(text);
  const response = req.url!.endsWith("/embeddings") ? { http: 200, body: JSON.stringify(vectors(body)) } : await answer(body);
  res.writeHead(response.http, { "Content-Type": "application/json" }).end(response.body);
};
// La segunda dirección también es esta computadora, pero Kora no la reconoce: sirve para probar un modelo de paga.
export const PAID_URL = `http://127.0.0.2:${PORT}/v1`;
// "unref": no impiden que el proceso termine.
for (const address of ["127.0.0.1", "127.0.0.2"]) createServer(handleMessage).listen(PORT, address).unref();
