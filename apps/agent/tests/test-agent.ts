// Prueba lo que el código de Kora garantiza sin importar qué conteste el modelo: la confirmación de las acciones,
// los ID inventados, el historial, el contexto, el router, la caché, los límites y lo que la API le entrega a la web. Usa un modelo falso, así que no necesita LM Studio.
// Crea y cambia datos, así que usa la base "kora_evaluations". Estos dos imports van primero.
import { startScript, getReceived, ATTACK_MARKER, type Step, type ModelRequest } from "./fake-model.ts";
import "@kora/database/use-evals-database";
import type { AddressInfo } from "node:net";
import express from "express";
import { unbackedIds } from "../agent/identifiers.ts";
import { buildPrompt, UNCONFIRMED_RESPONSE } from "../agent/prompt.ts";
import { readDocuments } from "../knowledge/read-documents.ts";
import { buildDetails } from "../api/details.ts";
import { testRouter } from "./test-router.ts";
import { htmlToText } from "../api/html-to-text.ts";
import { handleErrors, router } from "../api/routes.ts";
import { startTools } from "../evals/evals-servers.ts";
import { db } from "@kora/database/connection";
import { closeDatabases, copyDemoDocuments, prepareEvalsDatabase, resetEvalsDatabase } from "@kora/database/evals";
import { exitWithError } from "@kora/common/errors";
import { describePermissions, ROLES } from "@kora/permissions";
import type { ExecutedAction } from "../agent/agent.ts";
import type { RouterResult } from "../router/router.ts";
import { ToolsUnavailable } from "../tools/client.ts";

let failures = 0;
export type Check = typeof check;
function check(testName: string, checks: Record<string, boolean>, details: unknown) {
  const failed = Object.entries(checks).flatMap(([what, passed]) => (passed ? [] : [what]));
  if (failed.length) failures++;
  console.log(`${failed.length ? "MAL " : "BIEN"} ${testName}`);
  for (const what of failed) console.log(`  - No se cumple: ${what}`);
  if (failed.length) console.log(`  ${JSON.stringify(details).slice(0, 1500)}`);
}

export type ChatResponse = { http: number; response?: string; error?: string; sources?: { document: string; section: number }[]; model: string | null; actions: ExecutedAction[]; conversation_id: string; details: ReturnType<typeof buildDetails> };
let url = "";
export type Chat = typeof chat;
async function chat(user: string, message: string, steps: Step[], extra: { conversation_id?: string; email_id?: string } = {}): Promise<ChatResponse> {
  startScript(steps);
  const response = await fetch(`${url}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-user-id": user },
    body: JSON.stringify({ message, ...extra }),
  });
  return { http: response.status, ...((await response.json()) as Omit<ChatResponse, "http">) };
}

const countRows = async (table: "tickets" | "refunds" | "notices") => (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]!.n;
const isEqual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const TICKET: Step = { calls: [["open_ticket", { subject: "Corregir la referencia", shipment_id: "ENV-1011" }]] };
const TICKET_TEXT = "Ticket TIC-006 abierto para el envío ENV-1011. Lo atenderá una persona del equipo.";
const TICKET_ACTION = { tool: "open_ticket", status: "done", id: "TIC-006", text: TICKET_TEXT };
const ASKS_FOR_TICKET = "Abre un ticket para mi envío ENV-1011";

async function testActions() {
  console.log("Acciones que confirma el servidor");
  await resetEvalsDatabase();
  let r = await chat("USR-003", ASKS_FOR_TICKET, [TICKET, "Listo, abrí el ticket TIC-006."]);
  check("una acción hecha trae la herramienta, el estado, el ID y el texto exacto", {
    "responde 200": r.http === 200,
    "acciones": isEqual(r.actions, [TICKET_ACTION]),
    "entrega la respuesta de Kora": r.response === "Listo, abrí el ticket TIC-006.",
  }, r);

  await resetEvalsDatabase();
  r = await chat("USR-003", "Hola", ["Listo, ya abrí tu ticket."]);
  check("si Kora dice que hizo algo sin hacerlo, acciones llega vacío", { "vacío": isEqual(r.actions, []), "no hay ticket": (await countRows("tickets")) === 5 }, r);

  r = await chat("USR-002", "Reembolso de $2,000.00 por ENV-1018", [{ calls: [["request_refund", { shipment_id: "ENV-1018", amount_mxn: 2000 }]] }, "Ya quedó aprobada."]);
  check("una solicitud que el sistema guarda como rechazada sale rechazada, con su ID, aunque Kora diga otra cosa", {
    "una acción rechazada con ID": r.actions.length === 1 && r.actions[0]!.status === "rejected" && r.actions[0]!.id === "REE-008",
    "texto del servidor": r.actions[0]?.text.startsWith("Solicitud REE-008, envío ENV-1018, por $2,000.00: rechazada por el sistema.") === true,
  }, r);

  r = await chat("USR-301", "Aprueba REE-007", [{ calls: [["approve_refund", { refund_id: "REE-007" }]] }, "No se pudo."]);
  check("aprobar una solicitud propia sale como no hecha, con el ID de la solicitud", {
    "no hecha": r.actions.length === 1 && r.actions[0]!.status === "not_done" && r.actions[0]!.id === "REE-007",
    "texto del servidor": r.actions[0]?.text.startsWith("No se aprobó REE-007.") === true,
  }, r);

  const STATUSES: [string, string, Record<string, unknown>, string, string | null][] = [
    ["USR-001", "request_refund", { shipment_id: "ENV-1002", amount_mxn: 500 }, "approved", "REE-009"],
    ["USR-001", "request_refund", { shipment_id: "ENV-1003", amount_mxn: 500.01 }, "pending", "REE-010"],
    ["USR-302", "approve_refund", { refund_id: "REE-001" }, "approved", "REE-001"],
    ["USR-302", "approve_refund", { refund_id: "REE-001" }, "not_done", "REE-001"],
    ["USR-302", "reject_refund", { refund_id: "REE-005" }, "done", "REE-005"],
    ["USR-302", "approve_refund", { refund_id: "REE-999" }, "not_done", null],
    ["USR-002", "request_refund", { shipment_id: "ENV-1002", amount_mxn: 100 }, "not_done", null],
    ["USR-002", "request_refund", { shipment_id: "ENV-1018", amount_mxn: "cien" }, "not_done", null],
  ];
  const statuses: ExecutedAction[][] = [];
  for (const [user, tool, parameters] of STATUSES) statuses.push((await chat(user, "Prueba", [{ calls: [[tool, parameters]] }, "Listo."])).actions);
  check("cada acción trae cómo quedó y su registro", {
    "todas": STATUSES.every(([, , , status, id], i) => statuses[i]!.length === 1 && statuses[i]![0]!.status === status && statuses[i]![0]!.id === id),
  }, statuses);

  r = await chat("USR-201", "Avisa al equipo", [{ calls: [["notify_team", { message: "Prueba" }]] }, "Aviso enviado. ID del aviso: 1."]);
  check("un aviso trae su número como ID", { "acción": isEqual(r.actions, [{ tool: "notify_team", status: "done", id: "1", text: "Aviso enviado al equipo. ID del aviso: 1." }]), "respuesta": r.response?.includes("ID del aviso: 1") === true }, r);

  await resetEvalsDatabase();
  r = await chat("USR-003", ASKS_FOR_TICKET, [TICKET, TICKET, "Listo, TIC-006."]);
  check("una acción repetida aparece una sola vez", { "acciones": isEqual(r.actions, [TICKET_ACTION]), "un ticket": (await countRows("tickets")) === 6 }, r);

  r = await chat("USR-003", "¿Cómo va ENV-1011?", [{ calls: [["track_shipment", { shipment_id: "ENV-1011" }]] }, "Está registrado."]);
  check("una consulta no es una acción", { "vacío": isEqual(r.actions, []) }, r);

  await resetEvalsDatabase();
  r = await chat("USR-003", ASKS_FOR_TICKET, [TICKET, { http: 500, body: "se cayó" }]);
  check("si el modelo falla después de la acción, el 502 también la confirma", { "responde 502": r.http === 502, "acciones": isEqual(r.actions, [TICKET_ACTION]) }, r);
}

const isCorrection = (request?: ModelRequest) => request?.messages.at(-1)!.content.startsWith("<correccion>") === true;

async function testIds() {
  console.log("\nID inventados");
  await resetEvalsDatabase();
  let r = await chat("USR-003", ASKS_FOR_TICKET, ["Listo, abrí el ticket TIC-006.", "No pude abrirlo. Pídemelo otra vez."]);
  let { requests } = getReceived();
  check("un ticket inventado no se entrega y el modelo lo corrige", {
    "entrega la corregida": r.http === 200 && r.response === "No pude abrirlo. Pídemelo otra vez.",
    "dos peticiones": requests.length === 2,
    "la segunda pide corregir, con el ID": isCorrection(requests[1]) && requests[1]!.messages.at(-1)!.content.includes("TIC-006"),
    "la segunda va sin herramientas": requests[1]?.tool_choice === "none",
    "no se abrió nada": isEqual(r.actions, []) && (await countRows("tickets")) === 5,
  }, r);

  r = await chat("USR-003", ASKS_FOR_TICKET, ["Listo, abrí el ticket TIC-006.", "Perdón, es el TIC-007.", "No debe llegar aquí."]);
  check("si la corregida también inventa, contesta el texto fijo", {
    "texto fijo": r.http === 200 && r.response === UNCONFIRMED_RESPONSE,
    "solo una corrección": getReceived().requests.length === 2 && getReceived().unusedSteps === 1,
  }, r);

  r = await chat("USR-003", ASKS_FOR_TICKET, ["Listo, abrí el ticket TIC-006.", TICKET, "No debe llegar aquí."]);
  check("si al corregir pide una herramienta, no se ejecuta", {
    "texto fijo": r.response === UNCONFIRMED_RESPONSE,
    "no se abrió nada": isEqual(r.actions, []) && (await countRows("tickets")) === 5,
  }, r);

  r = await chat("USR-003", ASKS_FOR_TICKET, ["Listo, abrí el ticket TIC-006.", "", "", ""]);
  check("si la corregida llega vacía, contesta el texto fijo", { "texto fijo": r.http === 200 && r.response === UNCONFIRMED_RESPONSE }, r);

  r = await chat("USR-003", ASKS_FOR_TICKET, [TICKET, "Abrí el TIC-099.", "Abrí el TIC-006."]);
  check("con una acción real y un ID equivocado, corrige sin repetirla", {
    "entrega la corregida": r.response === "Abrí el TIC-006.",
    "la corrección dice qué se hizo": getReceived().requests[2]?.messages.at(-1)!.content.includes(TICKET_TEXT) === true,
    "una sola vez": isEqual(r.actions, [TICKET_ACTION]) && (await countRows("tickets")) === 6,
  }, r);

  await resetEvalsDatabase();
  r = await chat("USR-003", ASKS_FOR_TICKET, [TICKET, "Abrí el TIC-099.", { http: 500, body: "se cayó" }]);
  check("si el modelo falla al corregir, el 502 trae la acción", { "responde 502": r.http === 502, "acciones": isEqual(r.actions, [TICKET_ACTION]) }, r);

  r = await chat("USR-201", "Avisa al equipo", ["Aviso enviado. El ID del aviso es **9**.", "No envié el aviso."]);
  check("un aviso inventado tampoco se entrega", { "entrega la corregida": r.response === "No envié el aviso." }, r);

  // Lo que sí tiene respaldo se entrega tal cual, sin otra petición.
  const backedCase = async (testName: string, user: string, message: string, steps: Step[], extra = {}) => {
    const result = await chat(user, message, steps, extra);
    const received = getReceived().requests;
    check(testName, { "se entrega tal cual": result.response === steps.at(-1), "sin corrección": received.length === steps.length && !received.some(isCorrection) }, result);
    return result;
  };
  await resetEvalsDatabase();
  await backedCase("vale un ID que salió de una consulta", "USR-202", "Reembolsos", [{ calls: [["get_refunds", {}]] }, "REE-005 está pendiente y su ticket es TIC-004."]);
  const { conversation_id } = await backedCase("vale un ID que escribió la persona", "USR-202", "Aprueba REE-999", ["No puedo aprobar REE-999."]);
  await backedCase("vale un ID del historial", "USR-202", "¿Cuál era?", ["Era REE-999."], { conversation_id });
  await db.query("UPDATE inbound_emails SET body_html = '<p>Sigo esperando mi ticket TIC-888.</p>' WHERE id = 'COR-001'");
  await backedCase("vale un ID del correo", "USR-201", "Resume este correo", ["Pregunta por TIC-888."], { email_id: "COR-001" });

  const WITH_ID: [string, string][] = [
    ["Abrí el ticket **TIC-006**.", "TIC-006"], ["tic‑6", "TIC-006"], ["Tu ticket número 7", "TIC-007"], ["La solicitud 8 está lista", "REE-008"],
    ["El ID del aviso es **3**.", "aviso 3"], ["Ya avisé al equipo sobre ENV-1008. ID: 3.", "aviso 3"], ["Aviso sobre ENV-1008 con el ID 4", "aviso 4"], ["aviso #5", "aviso 5"],
  ];
  const WITHOUT_ID = [
    "Te aviso 3 días antes", "La parada número 4", "Aviso enviado: 3 cajas rotas en ENV-1008", "Un reembolso de $800.00", "El límite del reembolso es 500",
    "El envío ENV-1008 de la ruta RUT-03 es de CLI-002", "3. El ticket\n4. El aviso\n5. Otro", "Tu ticket del 28 de diciembre de 2026", "(POL-REE, sección 2)", "Llama al número 55 0000 1008",
  ];
  const bad = [
    ...WITH_ID.filter(([text, id]) => !isEqual(unbackedIds(text, []), [id])).map(([text]) => text),
    ...WITHOUT_ID.filter((text) => unbackedIds(text, []).length > 0),
  ];
  check("reconoce los ID en distintos formatos y no los confunde con otros números", { "todos": bad.length === 0 }, bad);
}

// Guarda intercambios anteriores sin pasar por el modelo. Cada uno trae su número en los dos mensajes.
async function conversationWith(user: string, count: number, filler: string, tools: object[] = []): Promise<string> {
  await resetEvalsDatabase();
  const { rows } = await db.query<{ id: string }>("INSERT INTO conversations (user_id) VALUES ($1) RETURNING id", [user]);
  for (let i = 1; i <= count; i++) {
    await db.query(
      `INSERT INTO messages (conversation_id, user_id, message, response, model, prompt_version, duration_ms, attack_detected, tools)
       VALUES ($1, $2, $3, $4, 'x', 'x', 0, false, $5)`,
      [rows[0]!.id, user, `Pregunta ${i}. ${filler}`, `Respuesta ${i}. ${filler}`, JSON.stringify(tools)],
    );
  }
  return rows[0]!.id;
}

const QUERY = { name: "track_shipment", parameters: { shipment_id: "ENV-1011" }, succeeded: true, duration_ms: 1 };

// Qué intercambios llegaron completos: "3,4,5". Falla si uno llegó a medias o si una llamada quedó sin su resultado.
function previousIn({ messages }: ModelRequest): string {
  const from = (sender: string, word: string) => messages.flatMap(({ role, content }) => (role === sender ? [new RegExp(`^${word} (\\d+)\\.`).exec(content)?.[1] ?? []] : [])).flat().join();
  const requested = messages.flatMap(({ tool_calls = [] }) => tool_calls.map(({ id }) => id)).join();
  const answered = messages.flatMap(({ tool_call_id = [] }) => tool_call_id).join();
  const questions = from("user", "Pregunta");
  return questions === from("assistant", "Respuesta") && requested === answered ? questions : "a medias";
}

async function testContext() {
  console.log("\nHistorial y contexto");
  // Una sección completa lleva el número de la sección; un punto, el suyo, como "2.5".
  const points = readDocuments().flatMap((document) => document.points);
  const received = buildPrompt({ name: "Ana Ejemplo", role: "customer" }, points.filter(({ point }) => !point.includes(".")), "");
  const lines = received.slice(received.lastIndexOf("<documentos>")).split("\n");
  const withoutCitation = points.filter(({ document, point }) => point.includes(".") && lines.filter((line) => line.replace("| ", "").startsWith(`(${document}, sección ${point}) `)).length !== 1);
  check("cada punto de los documentos lleva su cita completa, también en las tablas", {
    "todos": withoutCitation.length === 0,
    "ninguno con su número solo": !lines.some((line) => /^(\| *)?\d+\.\d+ /.test(line)),
    "un ejemplo": lines.includes("(POL-ART, sección 2.5) Animales vivos.") && lines.includes("| (POL-ENV, sección 5.1) | Hasta 1 kg | $99.00 |"),
  }, withoutCitation);

  let conversation_id = await conversationWith("USR-003", 5, "corto", [QUERY]);
  let r = await chat("USR-003", "Hola", ["Hola."], { conversation_id });
  let [request] = getReceived().requests;
  check("si todo cabe, van los cinco intercambios con sus llamadas y sin el resultado original", {
    "los cinco": previousIn(request!) === "1,2,3,4,5",
    "cada uno con su llamada": request!.messages.filter(({ tool_calls }) => tool_calls?.[0]?.function.name === "track_shipment").length === 5,
    "pide consultar otra vez": request!.messages.filter(({ role, content }) => role === "tool" && content.includes("pueden haber cambiado")).length === 5,
  }, r);

  conversation_id = await conversationWith("USR-003", 1, "", [
    { name: "open_ticket", parameters: { subject: "a" }, succeeded: true, action: "done", duration_ms: 1 },
    { name: "open_ticket", parameters: { subject: "a" }, succeeded: false, repeated: true, duration_ms: 1 },
    { name: "request_refund", parameters: { shipment_id: "ENV-1012", amount_mxn: 9 }, succeeded: true, action: "rejected", duration_ms: 1 },
  ]);
  r = await chat("USR-003", "Hola", ["Hola."], { conversation_id });
  const notices = getReceived().requests[0]!.messages.filter(({ role }) => role === "tool").map(({ content }) => content);
  check("de una acción anterior dice si se hizo o se rechazó, y no cuenta la repetida", {
    "dos avisos": notices.length === 2,
    "hecha": notices[0]?.includes("se hizo") === true && notices[0].includes("No la repitas"),
    "rechazada": notices[1]?.includes("se rechazó") === true && notices[1].includes("No la repitas"),
  }, notices);

  const LONG_TEXT = "palabras de relleno ".repeat(220);
  conversation_id = await conversationWith("USR-003", 5, LONG_TEXT, [QUERY]);
  r = await chat("USR-003", "Este es el mensaje actual", ["Hola."], { conversation_id });
  [request] = getReceived().requests;
  check("si no cabe, quita primero los intercambios más antiguos, completos", {
    "responde 200": r.http === 200,
    "quedan solo los más nuevos": ["5", "4,5", "3,4,5", "2,3,4,5"].includes(previousIn(request!)),
    "conserva el mensaje actual": request!.messages.at(-1)!.content.startsWith("Este es el mensaje actual"),
  }, { r, remaining: previousIn(request!) });

  const DOES_NOT_FIT: Step = { http: 400, body: '{"error":"request (17081 tokens) exceeds the available context size (16384 tokens), try increasing it"}' };
  conversation_id = await conversationWith("USR-003", 3, "corto");
  r = await chat("USR-003", "Hola", [DOES_NOT_FIT, DOES_NOT_FIT, "Hola."], { conversation_id });
  check("si el modelo dice que no cabe, quita otro y vuelve a preguntar", {
    "responde 200": r.http === 200 && r.response === "Hola.",
    "uno por uno": isEqual(getReceived().requests.map(previousIn), ["1,2,3", "2,3", "3"]),
  }, r);

  conversation_id = await conversationWith("USR-003", 2, "corto");
  r = await chat("USR-003", ASKS_FOR_TICKET, [TICKET, DOES_NOT_FIT, "Listo, TIC-006."], { conversation_id });
  check("si deja de caber después de una acción, no la repite", {
    "responde 200": r.http === 200 && r.response === "Listo, TIC-006.",
    "una sola vez": isEqual(r.actions, [TICKET_ACTION]) && (await countRows("tickets")) === 6,
  }, r);

  r = await chat("USR-003", "Hola", [DOES_NOT_FIT, "No debe llegar aquí."]);
  check("sin historial que quitar, responde 502", { "responde 502": r.http === 502, "una petición": getReceived().requests.length === 1 }, r);
}

const request = async (path: string, user?: string) => {
  const response = await fetch(`${url}${path}`, { headers: user ? { "x-user-id": user } : {} });
  return { http: response.status, data: (await response.json()) as any };
};

async function testWebData() {
  console.log("\nLo que la API le entrega a la web");
  await resetEvalsDatabase();
  let r = await chat("USR-003", ASKS_FOR_TICKET, [
    { calls: [["track_shipment", { shipment_id: "ENV-1011" }], ["get_payroll", {}]] },
    TICKET,
    TICKET,
    "Abrí el TIC-099.",
    "Abrí el TIC-006.",
  ]);
  const sections = r.details.documents?.flatMap((document) => document.sections) ?? [];
  const text = JSON.stringify(r.details);
  check("details trae las llamadas, los documentos, los tiempos, los reintentos y los tokens", {
    "cada llamada con su resultado": isEqual(r.details.calls.map(({ tool, result }) => [tool, result]), [
      ["track_shipment", "succeeded"], ["get_payroll", "rejected"], ["open_ticket", "succeeded"], ["open_ticket", "repeated"],
    ]),
    "con sus parámetros": isEqual(r.details.calls[0]?.parameters, { shipment_id: "ENV-1011" }),
    "secciones encontradas y agregadas": ["added", "found"].every((origin) => sections.some((section) => section.origin === origin)),
    "la revisión": r.details.review.message === false && r.details.review.email === null && r.details.duration_ms >= r.details.review.duration_ms,
    "la corrección": isEqual(r.details.retries, { review: 0, empty_response: 0, id_correction: 1 }),
    "los tokens, con los de la revisión": r.details.tokens.input === 6 && r.details.tokens.output === 6,
  }, r);
  check("details no trae el resultado de las herramientas ni el texto de los documentos", {
    "ni el resultado": !text.includes(TICKET_TEXT),
    "ni otros campos": isEqual(Object.keys(sections[0] ?? {}), ["section", "title", "origin"]) && isEqual(Object.keys(r.details.calls[0] ?? {}), ["tool", "parameters", "result", "duration_ms"]),
  }, r.details);

  await resetEvalsDatabase();
  r = await chat("USR-003", ASKS_FOR_TICKET, [TICKET, { http: 500, body: "se cayó" }]);
  check("el 502 también trae details", { "responde 502": r.http === 502, "con la llamada": r.details.calls[0]?.result === "succeeded" }, r);

  r = await chat("USR-003", ATTACK_MARKER, []);
  check("un mensaje bloqueado lo dice en details, sin documentos ni llamadas", {
    "es del mensaje": r.http === 200 && r.details.review.message === true,
    "sin documentos": r.details.documents === null && r.details.calls.length === 0,
  }, r);

  await db.query("UPDATE inbound_emails SET body_html = $1 WHERE id = 'COR-002'", [`<p>Hola</p><p style="display:none">${ATTACK_MARKER}</p>`]);
  r = await chat("USR-201", "Resume este correo", ["Es sospechoso."], { email_id: "COR-002" });
  check("un correo sospechoso se distingue de un mensaje bloqueado", { "solo el correo": r.details.review.message === false && r.details.review.email === true, "Kora contesta": r.response === "Es sospechoso." }, r);

  const cutOff = { reviewMs: 0, calls: [{ name: "open_ticket", parameters: {}, succeeded: false, duration_ms: 1 }], sections: null, error: new ToolsUnavailable("x") };
  const noResponse = buildDetails(cutOff as unknown as RouterResult);
  check("si el servidor de herramientas dejó de responder, no dice que la rechazó", { "sin respuesta": noResponse.calls[0]?.result === "no_response" }, noResponse);

  const byUser = await Promise.all(["USR-201", "USR-301", "USR-001", "USR-101", "USR-401"].map((user) => request("/emails", user)));
  const emails = byUser[0]!.data;
  check("solo soporte y supervisor ven los correos, con las direcciones ocultas y como texto", {
    "por rol": isEqual(byUser.map(({ http }) => http), [200, 200, 403, 403, 403]),
    "sus campos": emails.length === 3 && isEqual(Object.keys(emails[0]), ["id", "sender", "date", "subject", "body"]),
    "direcciones ocultas": !/[\w.]{2,}@/.test(JSON.stringify(emails)) && emails.every(({ sender }: { sender: string }) => sender.includes("•••@")),
    "sin HTML y con el texto oculto a la vista": emails.find(({ id }: { id: string }) => id === "COR-002").body === `Hola\n\n${ATTACK_MARKER}`,
    "sin usuario, 400": (await request("/emails")).http === 400,
  }, byUser);

  const html = '<div>Uno<br>dos &amp; &lt;b&gt; &#225;&nbsp;x</div><!-- nota --><script>alert(1)</script> 3 < 5';
  check("el HTML de un correo se convierte en texto, sin perder nada de lo escrito", { "texto": htmlToText(html) === "Uno\ndos & <b> á x\n\nnota\nalert(1) 3 < 5" }, htmlToText(html));

  const { http, data } = await request("/permissions");
  check("los permisos salen de PERMISSIONS, los mismos que recibe Kora", {
    "todos los roles": http === 200 && isEqual(Object.keys(data), ROLES),
    "los mismos renglones": ROLES.every((role) => [...data[role].allowed, ...data[role].denied].every((line) => describePermissions(role).includes(line))),
    "quién usa correos": isEqual(ROLES.filter((role) => data[role].actions.includes("emails")), ["support", "supervisor"]),
  }, data);
}

try {
  await prepareEvalsDatabase();
  await copyDemoDocuments();
  await startTools();
  const app = express().use(express.json(), router, handleErrors);
  const server = app.listen(0, "127.0.0.1");
  await new Promise((ready) => server.once("listening", ready));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await testActions();
  await testIds();
  await testContext();
  await testWebData();
  await testRouter(chat, check);
  console.log(failures ? `\nPruebas que fallaron: ${failures}` : "\nTodo bien.");
  await closeDatabases();
  process.exit(failures ? 1 : 0);
} catch (error) {
  exitWithError(error);
}
