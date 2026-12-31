// Deja listos los modelos de Kora en el LM Studio de esta computadora, con el comando "lms".
// Si ya lo están, no hace nada. Nunca descarga de la memoria un modelo que no sea de Kora.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify, stripVTControlCharacters } from "node:util";
import { z } from "zod";
import { config } from "@kora/common/config";
import { errorText } from "@kora/common/errors";
import { runsLocally } from "./provider.ts";

const TIMEOUT_MS = 300_000;

type Model = { name: string; url: string; context: number; options: string[] };

// El de búsqueda va primero: si entra después del LLM, puede no caber.
const MODELS: Model[] = [
  { name: config.EMBED_MODEL, url: config.EMBED_BASE_URL, context: 1024, options: ["--gpu", "off"] },
  // Con un proveedor de paga, el LLM no se carga aquí.
  ...(config.LLM_PROVIDER === "openai_compatible"
    ? [{ name: config.LLM_MODEL, url: config.LLM_BASE_URL, context: config.LLM_CONTEXT, options: [] }]
    : []),
];

const portOf = ({ url }: Model) => Number(new URL(url).port || 80);

const installed = join(homedir(), ".lmstudio", "bin", process.platform === "win32" ? "lms.exe" : "lms");
const LMS = existsSync(installed) ? installed : "lms";

async function lms(...parameters: string[]): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)(LMS, parameters, { timeout: TIMEOUT_MS, windowsHide: true });
    return stdout;
  } catch (error) {
    const { code, killed, stdout = "", stderr = "" } = error as { code?: unknown; killed?: boolean; stdout?: string; stderr?: string };
    if (code === "ENOENT") throw new Error('No se encontró el comando "lms". Instala LM Studio y ábrelo una vez.');
    if (killed) throw new Error(`"lms ${parameters.join(" ")}" no terminó en ${TIMEOUT_MS / 1000} segundos.`);
    // "lms" dibuja su avance con códigos de la terminal: se quitan esos códigos y las líneas de avance.
    const lines = stripVTControlCharacters(`${stderr}\n${stdout}`).split(/[\r\n]+/).map((line) => line.trim());
    throw new Error(lines.filter((line) => line && !line.startsWith("Loading ")).join(" ") || errorText(error));
  }
}

const serverSchema = z.object({ running: z.boolean(), port: z.number().nullish() });
const loadedSchema = z.array(
  z.object({ modelKey: z.string(), identifier: z.string(), contextLength: z.number().nullish(), ttlMs: z.number().nullish() }),
);
type LoadedModel = z.infer<typeof loadedSchema>[number];

const listLoaded = async () => loadedSchema.parse(JSON.parse(await lms("ps", "--json")));

const belongsTo = ({ name }: Model, loaded: LoadedModel) => loaded.modelKey === name || loaded.identifier === name;

// Si tiene TTL, LM Studio lo cargó por su cuenta y lo va a quitar solo.
const isReady = (model: Model, loaded: LoadedModel) =>
  loaded.identifier === model.name && loaded.contextLength === model.context && !loaded.ttlMs;

// Cualquier respuesta HTTP cuenta: solo importa si alguien usa ese puerto.
const someoneResponds = ({ url }: Model) =>
  fetch(url, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);

export async function prepareModels(): Promise<void> {
  const localModels = MODELS.filter(({ url }) => runsLocally(url));
  if (localModels.length === 0) return;

  const server = serverSchema.parse(JSON.parse(await lms("server", "status", "--json")));
  let port = server.running ? server.port : null;
  for (const model of localModels) {
    if (port !== portOf(model)) {
      // Otro programa sirve este modelo, o LM Studio ya usa otro puerto: no es nuestro asunto.
      if (port || (await someoneResponds(model))) {
        console.log(`${model.name}: no lo sirve LM Studio, así que no se carga.`);
        continue;
      }
      await lms("server", "start", "--port", String(portOf(model)));
      port = portOf(model);
      console.log(`Servidor de LM Studio encendido en el puerto ${port}.`);
    }
    await prepare(model);
  }
}

async function prepare(model: Model): Promise<void> {
  const { name, context, options } = model;
  const own = (await listLoaded()).filter((loaded) => belongsTo(model, loaded));
  if (own.some((loaded) => isReady(model, loaded))) {
    console.log(`${name}: ya estaba listo.`);
    return;
  }
  const start = performance.now();
  for (const { identifier } of own) await lms("unload", identifier);
  try {
    await lms("load", name, ...options, "--context-length", String(context), "--identifier", name, "--yes");
  } catch (error) {
    const others = (await listLoaded()).filter((loaded) => !MODELS.some((koraModel) => belongsTo(koraModel, loaded)));
    const advice = others.length
      ? `Si no cabe en la memoria, libera espacio con "lms unload". Estos no son de Kora: ${others.map(({ identifier }) => identifier).join(", ")}.`
      : "Si no cabe en la memoria, cierra otros programas que la usen.";
    throw new Error(`LM Studio no pudo cargar ${name}: ${errorText(error)}\n${advice}`);
  }
  console.log(`${name}: cargado en ${((performance.now() - start) / 1000).toFixed(1)} s.`);
}
