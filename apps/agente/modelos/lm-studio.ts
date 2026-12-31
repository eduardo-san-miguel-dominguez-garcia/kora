// Deja listos los modelos de Kora en el LM Studio de esta computadora, con el comando "lms".
// Si ya lo están, no hace nada. Nunca descarga de la memoria un modelo que no sea de Kora.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify, stripVTControlCharacters } from "node:util";
import { z } from "zod";
import { config } from "@kora/comun/configuracion";
import { textoDeError } from "@kora/comun/errores";
import { correEnEstaComputadora } from "./proveedor.ts";

const TIEMPO_MAXIMO_MS = 300_000;

type Modelo = { nombre: string; url: string; contexto: number; opciones: string[] };

// El de búsqueda va primero: si entra después del LLM, puede no caber.
const MODELOS: Modelo[] = [
  { nombre: config.EMBED_MODEL, url: config.EMBED_BASE_URL, contexto: 1024, opciones: ["--gpu", "off"] },
  // Con un proveedor de paga, el LLM no se carga aquí.
  ...(config.LLM_PROVIDER === "openai_compatible"
    ? [{ nombre: config.LLM_MODEL, url: config.LLM_BASE_URL, contexto: config.LLM_CONTEXT, opciones: [] }]
    : []),
];

const puertoDe = ({ url }: Modelo) => Number(new URL(url).port || 80);

const instalado = join(homedir(), ".lmstudio", "bin", process.platform === "win32" ? "lms.exe" : "lms");
const LMS = existsSync(instalado) ? instalado : "lms";

async function lms(...parametros: string[]): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)(LMS, parametros, { timeout: TIEMPO_MAXIMO_MS, windowsHide: true });
    return stdout;
  } catch (error) {
    const { code, killed, stdout = "", stderr = "" } = error as { code?: unknown; killed?: boolean; stdout?: string; stderr?: string };
    if (code === "ENOENT") throw new Error('No se encontró el comando "lms". Instala LM Studio y ábrelo una vez.');
    if (killed) throw new Error(`"lms ${parametros.join(" ")}" no terminó en ${TIEMPO_MAXIMO_MS / 1000} segundos.`);
    // "lms" dibuja su avance con códigos de la terminal: se quitan esos códigos y las líneas de avance.
    const lineas = stripVTControlCharacters(`${stderr}\n${stdout}`).split(/[\r\n]+/).map((linea) => linea.trim());
    throw new Error(lineas.filter((linea) => linea && !linea.startsWith("Loading ")).join(" ") || textoDeError(error));
  }
}

const esquemaServidor = z.object({ running: z.boolean(), port: z.number().nullish() });
const esquemaCargados = z.array(
  z.object({ modelKey: z.string(), identifier: z.string(), contextLength: z.number().nullish(), ttlMs: z.number().nullish() }),
);
type Cargado = z.infer<typeof esquemaCargados>[number];

const verCargados = async () => esquemaCargados.parse(JSON.parse(await lms("ps", "--json")));

const esDe = ({ nombre }: Modelo, cargado: Cargado) => cargado.modelKey === nombre || cargado.identifier === nombre;

// Si tiene TTL, LM Studio lo cargó por su cuenta y lo va a quitar solo.
const estaListo = (modelo: Modelo, cargado: Cargado) =>
  cargado.identifier === modelo.nombre && cargado.contextLength === modelo.contexto && !cargado.ttlMs;

// Cualquier respuesta HTTP cuenta: solo importa si alguien usa ese puerto.
const alguienResponde = ({ url }: Modelo) =>
  fetch(url, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);

export async function prepararModelos(): Promise<void> {
  const locales = MODELOS.filter(({ url }) => correEnEstaComputadora(url));
  if (locales.length === 0) return;

  const servidor = esquemaServidor.parse(JSON.parse(await lms("server", "status", "--json")));
  let puerto = servidor.running ? servidor.port : null;
  for (const modelo of locales) {
    if (puerto !== puertoDe(modelo)) {
      // Otro programa sirve este modelo, o LM Studio ya usa otro puerto: no es nuestro asunto.
      if (puerto || (await alguienResponde(modelo))) {
        console.log(`${modelo.nombre}: no lo sirve LM Studio, así que no se carga.`);
        continue;
      }
      await lms("server", "start", "--port", String(puertoDe(modelo)));
      puerto = puertoDe(modelo);
      console.log(`Servidor de LM Studio encendido en el puerto ${puerto}.`);
    }
    await preparar(modelo);
  }
}

async function preparar(modelo: Modelo): Promise<void> {
  const { nombre, contexto, opciones } = modelo;
  const suyos = (await verCargados()).filter((cargado) => esDe(modelo, cargado));
  if (suyos.some((cargado) => estaListo(modelo, cargado))) {
    console.log(`${nombre}: ya estaba listo.`);
    return;
  }
  const inicio = performance.now();
  for (const { identifier } of suyos) await lms("unload", identifier);
  try {
    await lms("load", nombre, ...opciones, "--context-length", String(contexto), "--identifier", nombre, "--yes");
  } catch (error) {
    const otros = (await verCargados()).filter((cargado) => !MODELOS.some((deKora) => esDe(deKora, cargado)));
    const consejo = otros.length
      ? `Si no cabe en la memoria, libera espacio con "lms unload". Estos no son de Kora: ${otros.map(({ identifier }) => identifier).join(", ")}.`
      : "Si no cabe en la memoria, cierra otros programas que la usen.";
    throw new Error(`LM Studio no pudo cargar ${nombre}: ${textoDeError(error)}\n${consejo}`);
  }
  console.log(`${nombre}: cargado en ${((performance.now() - inicio) / 1000).toFixed(1)} s.`);
}
