// Un modelo falso para probar a Kora sin LM Studio: contesta lo que diga el guion y guarda lo que recibió.
// Debe ser el primer import del archivo que lo use: cambia la configuración antes de que alguien la lea.
import "@kora/comun/entorno";
import { createServer, type RequestListener } from "node:http";
import { DIMENSIONES } from "@kora/base-de-datos/vectores";

const PUERTO = 4003;
const MODELO = "modelo-falso";
Object.assign(process.env, {
  LLM_PROVIDER: "openai_compatible",
  LLM_BASE_URL: `http://127.0.0.1:${PUERTO}/v1`,
  LLM_MODEL: MODELO,
  LLM_API_KEY: "",
  LLM_CONTEXT: "16384",
  EMBED_BASE_URL: `http://127.0.0.1:${PUERTO}/v1`,
});

type Mensaje = { role: string; content: string; tool_calls?: { id: string; function: { name: string; arguments: string } }[]; tool_call_id?: string };
export type Peticion = { messages: Mensaje[]; tool_choice?: string };

// Un texto, las herramientas que pide en una ronda, un error HTTP o un texto que tarda en llegar.
export type Paso = string | { llamadas: [nombre: string, parametros: object][] } | { http: number; cuerpo: string } | { tarda_ms: number; texto: string };

let guion: Paso[] = [];
let peticiones: Peticion[] = [];
// Cuántas veces se revisó un ataque, y cuántas peticiones cortó Kora antes de recibir la respuesta.
let revisiones = 0;
let canceladas = 0;

// La revisión de ataques va aparte: solo dice que sí cuando el texto trae esta marca.
export const MARCA_DE_ATAQUE = "ATAQUE-DE-PRUEBA";

// Lo que contestará Kora de aquí en adelante.
export function empezarGuion(pasos: Paso[]): void {
  guion = [...pasos];
  peticiones = [];
  revisiones = 0;
  canceladas = 0;
}
export const loRecibido = () => ({ peticiones, revisiones, canceladas, pasosSinUsar: guion.length });

async function contestar(peticion: Peticion): Promise<{ http: number; cuerpo: string }> {
  const esRevision = peticion.messages[0]!.content.startsWith("Eres el filtro de seguridad");
  if (esRevision) revisiones++;
  else peticiones.push(peticion);
  const siguiente: Paso = esRevision ? (peticion.messages.at(-1)!.content.includes(MARCA_DE_ATAQUE) ? "sí" : "no") : (guion.shift() ?? { http: 500, cuerpo: "El guion se terminó." });
  if (typeof siguiente === "object" && "http" in siguiente) return siguiente;
  const tarda = typeof siguiente === "object" && "tarda_ms" in siguiente;
  if (tarda) await new Promise((seguir) => setTimeout(seguir, siguiente.tarda_ms));
  const paso = tarda ? siguiente.texto : siguiente;
  const pide = typeof paso === "object";
  const message = {
    role: "assistant",
    content: pide ? "" : paso,
    ...(pide && {
      tool_calls: paso.llamadas.map(([name, parametros], i) => ({
        id: `llamada_${peticiones.length}_${i}`,
        type: "function",
        function: { name, arguments: JSON.stringify(parametros) },
      })),
    }),
  };
  return {
    http: 200,
    cuerpo: JSON.stringify({
      model: MODELO,
      choices: [{ finish_reason: pide ? "tool_calls" : "stop", message }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }),
  };
}

// El vector solo depende del largo del texto: basta para que la búsqueda funcione.
const vectores = ({ model, input }: { model: string; input: string[] }) => ({
  model,
  data: input.map((texto, index) => ({ index, embedding: Array.from({ length: DIMENSIONES }, (_, i) => (i === 0 ? 1 : i === 1 ? texto.length / 100 : 0)) })),
});

const atender: RequestListener = async (req, res) => {
  res.once("close", () => {
    if (!res.writableEnded) canceladas++;
  });
  let texto = "";
  for await (const parte of req) texto += parte;
  const cuerpo = JSON.parse(texto);
  const respuesta = req.url!.endsWith("/embeddings") ? { http: 200, cuerpo: JSON.stringify(vectores(cuerpo)) } : await contestar(cuerpo);
  res.writeHead(respuesta.http, { "Content-Type": "application/json" }).end(respuesta.cuerpo);
};
// La segunda dirección también es esta computadora, pero Kora no la reconoce: sirve para probar un modelo de paga.
export const URL_DE_PAGA = `http://127.0.0.2:${PUERTO}/v1`;
// "unref": no impiden que el proceso termine.
for (const direccion of ["127.0.0.1", "127.0.0.2"]) createServer(atender).listen(PUERTO, direccion).unref();
