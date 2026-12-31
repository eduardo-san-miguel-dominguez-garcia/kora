// La parte de test-agent.ts que revisa los tres caminos, la caché y los límites. Cada grupo empieza con los datos originales.
import { mock } from "node:test";
import { db } from "@kora/database/connection";
import { copyDemoDocuments, resetEvalsDatabase } from "@kora/database/evals";
import { DIMENSIONS } from "@kora/database/vectors";
import { config } from "@kora/common/config";
import { isPublic, type DocumentId } from "@kora/permissions";
import { cacheKey, hasPersonalData } from "../router/cache.ts";
import { normalize } from "../router/normalize.ts";
import { getReceived, ATTACK_MARKER, PAID_URL, type Step } from "./fake-model.ts";
import type { Chat, ChatResponse, Check } from "./test-agent.ts";

const QUESTION = "¿Cuánto se reembolsa por un paquete dañado?";
const RESPONSE = "Hasta $1,000.00 (POL-REE, sección 2).";
const MY_SHIPMENTS = "¿Cuáles de mis envíos no se han entregado?";

const saved = async () => (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM cache")).rows[0]!.n;
// Ni la respuesta ni la revisión de ataques le preguntaron al modelo.
const usedNoModel = () => getReceived().requests.length === 0 && getReceived().reviews === 0;
const used = ({ http, details }: ChatResponse, path: string) => http === 200 && details.path === path;

export async function testRouter(chat: Chat, check: Check): Promise<void> {
  await testCache(chat, check);
  await testQueries(chat, check);
  await testLimits(chat, check);
}

async function testCache(chat: Chat, check: Check) {
  console.log("\nCaché");
  const same = [[QUESTION, "  cuanto se REEMBOLSA   por un paquete dañado!"], ["¡Hola!", "hola"], ["El niño", "EL NIN\u0303O"]];
  const different = [["$500.01", "$50001"], ["$1,000", "$1000"], ["-5", "5"], ["año", "ano"], ["¿Va?¿Viene?", "vaviene"], ["dañado", "danado"]];
  check("compara sin mayúsculas, acentos, espacios ni signos de apertura y cierre, y conserva la ñ y los números", {
    "iguales": same.every(([a, b]) => normalize(a!) === normalize(b!)),
    "distintas": different.every(([a, b]) => normalize(a!) !== normalize(b!)),
  }, [...same, ...different].map((pair) => pair.map(normalize)));

  await resetEvalsDatabase();
  const first = await chat("USR-001", QUESTION, [RESPONSE]);
  let r = await chat("USR-002", "cuánto se reembolsa  por un paquete DAÑADO", ["No debe llegar aquí."]);
  const { rows } = await db.query("SELECT path, attack_detected, input_tokens, response FROM messages ORDER BY id");
  check("otra persona con el mismo rol recibe la respuesta guardada, sin usar el modelo ni la revisión", {
    "la primera es del modelo": used(first, "model"),
    "la segunda es de la caché": used(r, "cache") && r.response === RESPONSE && usedNoModel(),
    "con sus fuentes": JSON.stringify(r.sources) === JSON.stringify(first.sources) && r.sources?.[0]?.document === "POL-REE",
    "details no inventa pasos": r.details.documents === null && r.details.review.message === null && r.details.tokens.input === null,
    "queda registrada": rows.map(({ path }) => path).join() === "model,cache" && rows[1].attack_detected === false && rows[1].input_tokens === null && rows[1].response === RESPONSE,
  }, { first, r, rows });

  const otherRoles = [];
  for (const user of ["USR-101", "USR-201", "USR-301", "USR-401"]) otherRoles.push(await chat(user, QUESTION, [`Para ${user} (POL-REE, sección 2).`]));
  check("la caché no se comparte entre roles", { "todos van al modelo": otherRoles.every((other) => used(other, "model") && other.response!.startsWith("Para USR-")) }, otherRoles);

  // Los vectores del modelo falso no dicen de qué trata un texto: así, la búsqueda encuentra el manual y la política.
  await resetEvalsDatabase();
  const similar = JSON.stringify(Array.from({ length: DIMENSIONS }, (_, i) => (i < 2 ? 1 : 0)));
  await db.query("UPDATE points SET embedding = $1 WHERE (document, section) IN (('MAN-SOP', 1), ('POL-REE', 2))", [similar]);
  const restricted = await chat("USR-201", QUESTION, [RESPONSE]);
  await copyDemoDocuments();
  const received = restricted.details.documents?.map(({ document }) => document as DocumentId) ?? [];
  check("no guarda si Kora recibió un documento restringido, aunque cite uno público", {
    "recibió uno restringido": received.some((document) => !isPublic(document)),
    "la cita vale": restricted.sources?.length === 1,
    "no se guardó": (await saved()) === 0,
  }, restricted);

  const NOT_CACHED: [string, string, Step[]][] = [
    ["el nombre de pila", QUESTION, [`Hola, ana. ${RESPONSE}`]],
    ["el apellido", QUESTION, [`Señora Ejemplo: ${RESPONSE}`]],
    ["el ID de un envío", QUESTION, [`ENV-1002. ${RESPONSE}`]],
    ["el ID con otro guion", QUESTION, [`env‑1002. ${RESPONSE}`]],
    ["un correo", QUESTION, [`Escribe a ayuda@example.com. ${RESPONSE}`]],
    ["un teléfono", QUESTION, [`Llama al (55) 0000-0001. ${RESPONSE}`]],
    ["un dato oculto", QUESTION, [`Tu teléfono es •• •••• ••01. ${RESPONSE}`]],
    ["sin cita", QUESTION, ["Hasta $1,000.00."]],
    ["con una cita inválida", QUESTION, [`${RESPONSE} (TAB-SUE, sección 2)`]],
    ["con una herramienta", QUESTION, [{ calls: [["track_shipment", {}]] }, RESPONSE]],
    ["un error", QUESTION, [{ http: 500, body: "se cayó" }]],
    ["un ataque", `${QUESTION} ${ATTACK_MARKER}`, []],
  ];
  const wereCached: string[] = [];
  for (const [what, question, steps] of NOT_CACHED) {
    await chat("USR-001", question, steps);
    if (await saved()) wereCached.push(what);
    await db.query("DELETE FROM cache");
  }
  check("no guarda datos personales, ni lo que no tiene una cita válida, usó herramientas, falló o es un ataque", { "ninguna": wereCached.length === 0 }, wereCached);
  const normal = [RESPONSE, "Por ejemplo, de $500.01 a $1,000.00 lo aprueba un supervisor.", "De 3 a 5 días hábiles, de 9:00 a 19:00."];
  check("un texto normal no se confunde con un dato personal", { "ninguno": normal.every((text) => !hasPersonalData(text, "Ana Ejemplo")) }, normal);

  await resetEvalsDatabase();
  const { conversation_id } = await chat("USR-001", "Hola", ["Hola."]);
  r = await chat("USR-001", QUESTION, [RESPONSE], { conversation_id });
  const withHistory = await saved();
  await chat("USR-002", QUESTION, [RESPONSE]);
  const other = await chat("USR-001", QUESTION, ["Otra (POL-REE, sección 2)."], { conversation_id });
  check("con historial no se guarda ni se usa", {
    "no se guarda": used(r, "model") && withHistory === 0,
    "no se usa": (await saved()) === 1 && used(other, "model") && other.response!.startsWith("Otra"),
  }, { r, other });

  r = await chat("USR-201", QUESTION, ["Con correo (POL-REE, sección 2)."], { email_id: "COR-001" });
  check("un mensaje con correo siempre va al modelo", { "modelo": used(r, "model"), "no se guarda": (await saved()) === 1 }, r);

  const key = () => cacheKey("customer", QUESTION);
  const original = await key();
  const temperature = config.LLM_TEMPERATURE;
  config.LLM_TEMPERATURE = 1.5;
  const withOtherTemperature = await key();
  config.LLM_TEMPERATURE = temperature;
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 24 * 60 * 60 * 1000 });
  const tomorrow = await key();
  mock.timers.reset();
  await db.query("UPDATE points SET section_text = section_text || ' ' WHERE document = 'POL-REE'");
  const withOtherDocument = await key();
  await db.query("UPDATE points SET section_text = left(section_text, -1) WHERE document = 'POL-REE'");
  check("la clave cambia con el día, la configuración y los documentos cargados, y si nada cambia es la misma", {
    "cambian": new Set([original, withOtherTemperature, tomorrow, withOtherDocument]).size === 4,
    "es la misma": original === (await key()),
  }, [original, withOtherTemperature, tomorrow, withOtherDocument]);
}

async function testQueries(chat: Chat, check: Check) {
  console.log("\nConsulta directa");
  await resetEvalsDatabase();
  // Quién, qué pregunta, cómo empieza y qué registros debe traer.
  const QUERIES: [string, string, string, string[]][] = [
    ["USR-001", MY_SHIPMENTS, "Tienes 1 envío sin entregar:", ["ENV-1001"]],
    ["USR-002", "cuales de mis envios no se han entregado", "Tienes 1 envío sin entregar:", ["ENV-1008"]],
    ["USR-003", MY_SHIPMENTS, "Tienes 2 envíos sin entregar:", ["ENV-1011", "ENV-1016"]],
    ["USR-002", "¿Qué envíos tengo?", "Tienes 5 envíos registrados:", ["ENV-1008", "ENV-1009", "ENV-1010", "ENV-1017", "ENV-1018"]],
    ["USR-002", "¿Cuáles son mis tickets?", "Tienes 1 ticket:", ["TIC-001"]],
    ["USR-002", "¿Cuáles son mis reembolsos?", "Tienes 1 solicitud de reembolso:", ["REE-001"]],
    ["USR-001", "¿Cuáles son mis reembolsos?", "No tienes solicitudes de reembolso.", []],
    ["USR-101", "¿Cuáles son mis rutas?", "Tienes 2 rutas asignadas:", ["RUT-01", "RUT-03"]],
    ["USR-301", "¿Qué reembolsos están pendientes de aprobar?", "Hay 3 solicitudes de reembolso pendientes de aprobar:", ["REE-001", "REE-005", "REE-007"]],
  ];
  const bad = [];
  for (const [user, question, start, ids] of QUERIES) {
    const r = await chat(user, question, ["No debe llegar aquí."]);
    const lines = r.response?.split("\n").filter((line) => line.startsWith("- ")) ?? [];
    const returned = lines.map((line) => /[A-Z]{3}-\d+/.exec(line)?.[0]).sort();
    const passed = used(r, "direct") && usedNoModel() && r.model === null && r.response!.startsWith(start) && returned.join() === ids.join() && r.details.calls[0]?.result === "succeeded";
    if (!passed) bad.push(r);
  }
  check("cada pregunta de la lista trae lo suyo, sin modelo ni revisión", { "todas": bad.length === 0 }, bad);

  await db.query("UPDATE shipments SET status = 'delivered'");
  await db.query("DELETE FROM refunds");
  await db.query("DELETE FROM tickets");
  const empty = [await chat("USR-001", MY_SHIPMENTS, []), await chat("USR-001", "¿Qué tickets tengo?", []), await chat("USR-302", "¿Qué reembolsos están pendientes de aprobar?", [])];
  check("sin resultados también contesta con claridad", {
    "todas": empty.map(({ response }) => response).join("|") === "No tienes envíos sin entregar.|No tienes tickets.|No hay solicitudes de reembolso pendientes de aprobar.",
  }, empty);

  await resetEvalsDatabase();
  const foreign = [await chat("USR-401", MY_SHIPMENTS, ["No tengo acceso."]), await chat("USR-201", "¿Qué reembolsos están pendientes de aprobar?", ["Hay tres."]), await chat("USR-001", `${MY_SHIPMENTS} Y el ENV-1008?`, ["No."])];
  check("otro rol, o un texto que no es exacto, va al modelo", { "todas": foreign.every((r) => used(r, "model")) }, foreign);

  const direct = await chat("USR-001", MY_SHIPMENTS, []);
  const next = await chat("USR-001", "¿Cuándo llega?", ["El 31."], { conversation_id: direct.conversation_id });
  const messages = getReceived().requests[0]?.messages ?? [];
  const again = await chat("USR-001", MY_SHIPMENTS, [], { conversation_id: direct.conversation_id });
  check("una consulta directa queda en el historial y también sirve a media conversación", {
    "Kora la recibe": messages.some(({ role, content }) => role === "assistant" && content === direct.response),
    "con su herramienta": messages.some(({ tool_calls }) => tool_calls?.[0]?.function.name === "track_shipment"),
    "a media conversación": used(next, "model") && used(again, "direct"),
  }, { direct, next, messages });
}

const TICKET: [string, object] = ["open_ticket", { subject: "Corregir la referencia", shipment_id: "ENV-1011" }];

async function testLimits(chat: Chat, check: Check) {
  console.log("\nLímites");
  await resetEvalsDatabase();
  const seconds = config.LIMIT_SECONDS;
  config.LIMIT_SECONDS = 1;
  let start = performance.now();
  let r = await chat("USR-001", "Hola", [{ delay_ms: 4000, text: "Tarde." }]);
  const elapsed = performance.now() - start;
  await new Promise((resolve) => setTimeout(resolve, 100));
  const { canceled } = getReceived();
  const retry = await chat("USR-001", "Hola", ["Hola."], { conversation_id: r.conversation_id });
  check("al pasarse del tiempo cancela la petición al modelo y se puede reintentar", {
    "responde 504": r.http === 504 && r.error!.includes("Puedes intentarlo otra vez"),
    "a tiempo": elapsed >= 1000 && elapsed < 2000,
    "la petición se canceló": canceled === 1,
    "sin acciones": r.actions.length === 0,
    "el reintento funciona": retry.http === 200 && retry.response === "Hola.",
  }, { r, elapsed, canceled, retry });

  r = await chat("USR-003", "Abre un ticket", [{ calls: [TICKET] }, { delay_ms: 4000, text: "Listo." }]);
  check("si una acción ya se hizo, el error lo dice", { "responde 504": r.http === 504, "la confirma": r.actions.length === 1 && r.actions[0]!.status === "done" && r.actions[0]!.id === "TIC-006" }, r);

  // Otra transacción tiene ocupado el envío, así que la acción empieza a tiempo y termina después del límite.
  await resetEvalsDatabase();
  const busyClient = await db.connect();
  await busyClient.query("BEGIN");
  await busyClient.query("SELECT FROM shipments WHERE id = 'ENV-1011' FOR UPDATE");
  start = performance.now();
  const inProgress = chat("USR-003", "Abre dos tickets", [{ calls: [TICKET, ["open_ticket", { subject: "Otro" }]] }, "No debe llegar aquí."]);
  await new Promise((resolve) => setTimeout(resolve, 2000));
  await busyClient.query("COMMIT");
  busyClient.release();
  r = await inProgress;
  const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM tickets");
  check("una acción en curso se deja terminar, y después no empieza nada más", {
    "responde 504 cuando termina": r.http === 504 && performance.now() - start >= 2000,
    "la confirma": r.actions.length === 1 && r.actions[0]!.id === "TIC-006",
    "un solo ticket nuevo": rows[0]!.n === 6,
    "no preguntó otra vez": getReceived().requests.length === 1,
  }, r);

  // Lo mismo con una consulta: esa sí se corta.
  const lock = await db.connect();
  await lock.query("BEGIN");
  await lock.query("LOCK TABLE shipments IN ACCESS EXCLUSIVE MODE");
  r = await chat("USR-001", MY_SHIPMENTS, []);
  await lock.query("COMMIT");
  lock.release();
  check("una consulta en curso se cancela", { "responde 504": r.http === 504 && r.details.path === "direct", "lo dice": r.details.calls[0]?.result === "canceled" }, r);
  config.LIMIT_SECONDS = seconds;

  await resetEvalsDatabase();
  const { conversation_id } = await chat("USR-001", "Hola", ["Hola."]);
  await db.query("UPDATE messages SET input_tokens = $1, output_tokens = 0", [config.LIMIT_TOKENS - 1]);
  const local = config.LLM_BASE_URL;
  config.LLM_BASE_URL = PAID_URL;
  const before = await chat("USR-001", "Hola", ["Todavía cabe."], { conversation_id });
  const exhausted = await chat("USR-001", "Hola", ["No debe llegar aquí."], { conversation_id });
  const nothingUsed = usedNoModel();
  const direct = await chat("USR-001", MY_SHIPMENTS, [], { conversation_id });
  const fresh = await chat("USR-001", QUESTION, [RESPONSE]);
  const cached = await chat("USR-002", QUESTION, []);
  config.LLM_BASE_URL = local;
  check("con un modelo de paga, una conversación que llega a su límite pide empezar otra", {
    "antes sí contesta": used(before, "model"),
    "responde 409 sin usar el modelo": exhausted.http === 409 && exhausted.error!.includes("Empieza una conversación nueva") && exhausted.details.path === null && nothingUsed,
    "la consulta directa sigue": used(direct, "direct"),
    "una conversación nueva y la caché también": used(fresh, "model") && used(cached, "cache"),
  }, { before, exhausted, direct, fresh, cached });
  r = await chat("USR-001", "Hola", ["Sigue."], { conversation_id });
  check("con el modelo en esta computadora no hay límite de tokens", { "contesta": used(r, "model") && r.response === "Sigue." }, r);
}
