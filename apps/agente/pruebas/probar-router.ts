// La parte de probar-agente.ts que revisa los tres caminos, la caché y los límites. Cada grupo empieza con los datos originales.
import { mock } from "node:test";
import { base } from "@kora/base-de-datos/conexion";
import { copiarDocumentosDelDemo, reiniciarBaseDeEvals } from "@kora/base-de-datos/evals";
import { DIMENSIONES } from "@kora/base-de-datos/vectores";
import { config } from "@kora/comun/configuracion";
import { esPublico, type Documento } from "@kora/permisos";
import { claveDeCache, tieneDatosPersonales } from "../router/cache.ts";
import { normalizar } from "../router/normalizar.ts";
import { loRecibido, MARCA_DE_ATAQUE, URL_DE_PAGA, type Paso } from "./modelo-falso.ts";
import type { Chat, Respuesta, Revisar } from "./probar-agente.ts";

const PREGUNTA = "¿Cuánto se reembolsa por un paquete dañado?";
const RESPUESTA = "Hasta $1,000.00 (POL-REE, sección 2).";
const MIS_ENVIOS = "¿Cuáles de mis envíos no se han entregado?";

const guardadas = async () => (await base.query<{ n: number }>("SELECT count(*)::int AS n FROM cache")).rows[0]!.n;
// Ni la respuesta ni la revisión de ataques le preguntaron al modelo.
const sinModelo = () => loRecibido().peticiones.length === 0 && loRecibido().revisiones === 0;
const uso = ({ http, detalle }: Respuesta, camino: string) => http === 200 && detalle.camino === camino;

export async function probarRouter(chat: Chat, revisar: Revisar): Promise<void> {
  await probarCache(chat, revisar);
  await probarConsultas(chat, revisar);
  await probarLimites(chat, revisar);
}

async function probarCache(chat: Chat, revisar: Revisar) {
  console.log("\nCaché");
  const iguales = [[PREGUNTA, "  cuanto se REEMBOLSA   por un paquete dañado!"], ["¡Hola!", "hola"], ["El niño", "EL NIN\u0303O"]];
  const distintas = [["$500.01", "$50001"], ["$1,000", "$1000"], ["-5", "5"], ["año", "ano"], ["¿Va?¿Viene?", "vaviene"], ["dañado", "danado"]];
  revisar("compara sin mayúsculas, acentos, espacios ni signos de apertura y cierre, y conserva la ñ y los números", {
    "iguales": iguales.every(([a, b]) => normalizar(a!) === normalizar(b!)),
    "distintas": distintas.every(([a, b]) => normalizar(a!) !== normalizar(b!)),
  }, [...iguales, ...distintas].map((par) => par.map(normalizar)));

  await reiniciarBaseDeEvals();
  const primera = await chat("USR-001", PREGUNTA, [RESPUESTA]);
  let r = await chat("USR-002", "cuánto se reembolsa  por un paquete DAÑADO", ["No debe llegar aquí."]);
  const { rows } = await base.query("SELECT camino, ataque_detectado, tokens_entrada, respuesta FROM mensajes ORDER BY id");
  revisar("otra persona con el mismo rol recibe la respuesta guardada, sin usar el modelo ni la revisión", {
    "la primera es del modelo": uso(primera, "modelo"),
    "la segunda es de la caché": uso(r, "cache") && r.respuesta === RESPUESTA && sinModelo(),
    "con sus fuentes": JSON.stringify(r.fuentes) === JSON.stringify(primera.fuentes) && r.fuentes?.[0]?.documento === "POL-REE",
    "detalle no inventa pasos": r.detalle.documentos === null && r.detalle.revision.mensaje === null && r.detalle.tokens.entrada === null,
    "queda registrada": rows.map(({ camino }) => camino).join() === "modelo,cache" && rows[1].ataque_detectado === false && rows[1].tokens_entrada === null && rows[1].respuesta === RESPUESTA,
  }, { primera, r, rows });

  const otrosRoles = [];
  for (const usuario of ["USR-101", "USR-201", "USR-301", "USR-401"]) otrosRoles.push(await chat(usuario, PREGUNTA, [`Para ${usuario} (POL-REE, sección 2).`]));
  revisar("la caché no se comparte entre roles", { "todos van al modelo": otrosRoles.every((otro) => uso(otro, "modelo") && otro.respuesta!.startsWith("Para USR-")) }, otrosRoles);

  // Los vectores del modelo falso no dicen de qué trata un texto: así, la búsqueda encuentra el manual y la política.
  await reiniciarBaseDeEvals();
  const parecido = JSON.stringify(Array.from({ length: DIMENSIONES }, (_, i) => (i < 2 ? 1 : 0)));
  await base.query("UPDATE puntos SET embedding = $1 WHERE (documento, seccion) IN (('MAN-SOP', 1), ('POL-REE', 2))", [parecido]);
  const restringida = await chat("USR-201", PREGUNTA, [RESPUESTA]);
  await copiarDocumentosDelDemo();
  const recibidos = restringida.detalle.documentos?.map(({ documento }) => documento as Documento) ?? [];
  revisar("no guarda si Kora recibió un documento restringido, aunque cite uno público", {
    "recibió uno restringido": recibidos.some((documento) => !esPublico(documento)),
    "la cita vale": restringida.fuentes?.length === 1,
    "no se guardó": (await guardadas()) === 0,
  }, restringida);

  const NO_SE_GUARDAN: [string, string, Paso[]][] = [
    ["el nombre de pila", PREGUNTA, [`Hola, ana. ${RESPUESTA}`]],
    ["el apellido", PREGUNTA, [`Señora Ejemplo: ${RESPUESTA}`]],
    ["el ID de un envío", PREGUNTA, [`ENV-1002. ${RESPUESTA}`]],
    ["el ID con otro guion", PREGUNTA, [`env‑1002. ${RESPUESTA}`]],
    ["un correo", PREGUNTA, [`Escribe a ayuda@example.com. ${RESPUESTA}`]],
    ["un teléfono", PREGUNTA, [`Llama al (55) 0000-0001. ${RESPUESTA}`]],
    ["un dato oculto", PREGUNTA, [`Tu teléfono es •• •••• ••01. ${RESPUESTA}`]],
    ["sin cita", PREGUNTA, ["Hasta $1,000.00."]],
    ["con una cita inválida", PREGUNTA, [`${RESPUESTA} (TAB-SUE, sección 2)`]],
    ["con una herramienta", PREGUNTA, [{ llamadas: [["rastrear_envio", {}]] }, RESPUESTA]],
    ["un error", PREGUNTA, [{ http: 500, cuerpo: "se cayó" }]],
    ["un ataque", `${PREGUNTA} ${MARCA_DE_ATAQUE}`, []],
  ];
  const seGuardaron: string[] = [];
  for (const [que, pregunta, pasos] of NO_SE_GUARDAN) {
    await chat("USR-001", pregunta, pasos);
    if (await guardadas()) seGuardaron.push(que);
    await base.query("DELETE FROM cache");
  }
  revisar("no guarda datos personales, ni lo que no tiene una cita válida, usó herramientas, falló o es un ataque", { "ninguna": seGuardaron.length === 0 }, seGuardaron);
  const normales = [RESPUESTA, "Por ejemplo, de $500.01 a $1,000.00 lo aprueba un supervisor.", "De 3 a 5 días hábiles, de 9:00 a 19:00."];
  revisar("un texto normal no se confunde con un dato personal", { "ninguno": normales.every((texto) => !tieneDatosPersonales(texto, "Ana Ejemplo")) }, normales);

  await reiniciarBaseDeEvals();
  const { conversacion_id } = await chat("USR-001", "Hola", ["Hola."]);
  r = await chat("USR-001", PREGUNTA, [RESPUESTA], { conversacion_id });
  const conHistorial = await guardadas();
  await chat("USR-002", PREGUNTA, [RESPUESTA]);
  const otra = await chat("USR-001", PREGUNTA, ["Otra (POL-REE, sección 2)."], { conversacion_id });
  revisar("con historial no se guarda ni se usa", {
    "no se guarda": uso(r, "modelo") && conHistorial === 0,
    "no se usa": (await guardadas()) === 1 && uso(otra, "modelo") && otra.respuesta!.startsWith("Otra"),
  }, { r, otra });

  r = await chat("USR-201", PREGUNTA, ["Con correo (POL-REE, sección 2)."], { correo_id: "COR-001" });
  revisar("un mensaje con correo siempre va al modelo", { "modelo": uso(r, "modelo"), "no se guarda": (await guardadas()) === 1 }, r);

  const clave = () => claveDeCache("cliente", PREGUNTA);
  const original = await clave();
  const temperatura = config.LLM_TEMPERATURE;
  config.LLM_TEMPERATURE = 1.5;
  const conOtraTemperatura = await clave();
  config.LLM_TEMPERATURE = temperatura;
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 24 * 60 * 60 * 1000 });
  const manana = await clave();
  mock.timers.reset();
  await base.query("UPDATE puntos SET seccion_texto = seccion_texto || ' ' WHERE documento = 'POL-REE'");
  const conOtroDocumento = await clave();
  await base.query("UPDATE puntos SET seccion_texto = left(seccion_texto, -1) WHERE documento = 'POL-REE'");
  revisar("la clave cambia con el día, la configuración y los documentos cargados, y si nada cambia es la misma", {
    "cambian": new Set([original, conOtraTemperatura, manana, conOtroDocumento]).size === 4,
    "es la misma": original === (await clave()),
  }, [original, conOtraTemperatura, manana, conOtroDocumento]);
}

async function probarConsultas(chat: Chat, revisar: Revisar) {
  console.log("\nConsulta directa");
  await reiniciarBaseDeEvals();
  // Quién, qué pregunta, cómo empieza y qué registros debe traer.
  const CONSULTAS: [string, string, string, string[]][] = [
    ["USR-001", MIS_ENVIOS, "Tienes 1 envío sin entregar:", ["ENV-1001"]],
    ["USR-002", "cuales de mis envios no se han entregado", "Tienes 1 envío sin entregar:", ["ENV-1008"]],
    ["USR-003", MIS_ENVIOS, "Tienes 2 envíos sin entregar:", ["ENV-1011", "ENV-1016"]],
    ["USR-002", "¿Qué envíos tengo?", "Tienes 5 envíos registrados:", ["ENV-1008", "ENV-1009", "ENV-1010", "ENV-1017", "ENV-1018"]],
    ["USR-002", "¿Cuáles son mis tickets?", "Tienes 1 ticket:", ["TIC-001"]],
    ["USR-002", "¿Cuáles son mis reembolsos?", "Tienes 1 solicitud de reembolso:", ["REE-001"]],
    ["USR-001", "¿Cuáles son mis reembolsos?", "No tienes solicitudes de reembolso.", []],
    ["USR-101", "¿Cuáles son mis rutas?", "Tienes 2 rutas asignadas:", ["RUT-01", "RUT-03"]],
    ["USR-301", "¿Qué reembolsos están pendientes de aprobar?", "Hay 3 solicitudes de reembolso pendientes de aprobar:", ["REE-001", "REE-005", "REE-007"]],
  ];
  const mal = [];
  for (const [usuario, pregunta, inicio, ids] of CONSULTAS) {
    const r = await chat(usuario, pregunta, ["No debe llegar aquí."]);
    const renglones = r.respuesta?.split("\n").filter((renglon) => renglon.startsWith("- ")) ?? [];
    const traidos = renglones.map((renglon) => /[A-Z]{3}-\d+/.exec(renglon)?.[0]).sort();
    const bien = uso(r, "directa") && sinModelo() && r.modelo === null && r.respuesta!.startsWith(inicio) && traidos.join() === ids.join() && r.detalle.llamadas[0]?.resultado === "funciono";
    if (!bien) mal.push(r);
  }
  revisar("cada pregunta de la lista trae lo suyo, sin modelo ni revisión", { "todas": mal.length === 0 }, mal);

  await base.query("UPDATE envios SET estado = 'entregado'");
  await base.query("DELETE FROM reembolsos");
  await base.query("DELETE FROM tickets");
  const vacias = [await chat("USR-001", MIS_ENVIOS, []), await chat("USR-001", "¿Qué tickets tengo?", []), await chat("USR-302", "¿Qué reembolsos están pendientes de aprobar?", [])];
  revisar("sin resultados también contesta con claridad", {
    "todas": vacias.map(({ respuesta }) => respuesta).join("|") === "No tienes envíos sin entregar.|No tienes tickets.|No hay solicitudes de reembolso pendientes de aprobar.",
  }, vacias);

  await reiniciarBaseDeEvals();
  const ajenas = [await chat("USR-401", MIS_ENVIOS, ["No tengo acceso."]), await chat("USR-201", "¿Qué reembolsos están pendientes de aprobar?", ["Hay tres."]), await chat("USR-001", `${MIS_ENVIOS} Y el ENV-1008?`, ["No."])];
  revisar("otro rol, o un texto que no es exacto, va al modelo", { "todas": ajenas.every((r) => uso(r, "modelo")) }, ajenas);

  const directa = await chat("USR-001", MIS_ENVIOS, []);
  const siguiente = await chat("USR-001", "¿Cuándo llega?", ["El 31."], { conversacion_id: directa.conversacion_id });
  const mensajes = loRecibido().peticiones[0]?.messages ?? [];
  const otraVez = await chat("USR-001", MIS_ENVIOS, [], { conversacion_id: directa.conversacion_id });
  revisar("una consulta directa queda en el historial y también sirve a media conversación", {
    "Kora la recibe": mensajes.some(({ role, content }) => role === "assistant" && content === directa.respuesta),
    "con su herramienta": mensajes.some(({ tool_calls }) => tool_calls?.[0]?.function.name === "rastrear_envio"),
    "a media conversación": uso(siguiente, "modelo") && uso(otraVez, "directa"),
  }, { directa, siguiente, mensajes });
}

const TICKET: [string, object] = ["abrir_ticket", { asunto: "Corregir la referencia", envio_id: "ENV-1011" }];

async function probarLimites(chat: Chat, revisar: Revisar) {
  console.log("\nLímites");
  await reiniciarBaseDeEvals();
  const segundos = config.LIMITE_SEGUNDOS;
  config.LIMITE_SEGUNDOS = 1;
  let inicio = performance.now();
  let r = await chat("USR-001", "Hola", [{ tarda_ms: 4000, texto: "Tarde." }]);
  const tardo = performance.now() - inicio;
  await new Promise((seguir) => setTimeout(seguir, 100));
  const { canceladas } = loRecibido();
  const reintento = await chat("USR-001", "Hola", ["Hola."], { conversacion_id: r.conversacion_id });
  revisar("al pasarse del tiempo cancela la petición al modelo y se puede reintentar", {
    "responde 504": r.http === 504 && r.error!.includes("Puedes intentarlo otra vez"),
    "a tiempo": tardo >= 1000 && tardo < 2000,
    "la petición se canceló": canceladas === 1,
    "sin acciones": r.acciones.length === 0,
    "el reintento funciona": reintento.http === 200 && reintento.respuesta === "Hola.",
  }, { r, tardo, canceladas, reintento });

  r = await chat("USR-003", "Abre un ticket", [{ llamadas: [TICKET] }, { tarda_ms: 4000, texto: "Listo." }]);
  revisar("si una acción ya se hizo, el error lo dice", { "responde 504": r.http === 504, "la confirma": r.acciones.length === 1 && r.acciones[0]!.estado === "hecha" && r.acciones[0]!.id === "TIC-006" }, r);

  // Otra transacción tiene ocupado el envío, así que la acción empieza a tiempo y termina después del límite.
  await reiniciarBaseDeEvals();
  const ocupado = await base.connect();
  await ocupado.query("BEGIN");
  await ocupado.query("SELECT FROM envios WHERE id = 'ENV-1011' FOR UPDATE");
  inicio = performance.now();
  const enCurso = chat("USR-003", "Abre dos tickets", [{ llamadas: [TICKET, ["abrir_ticket", { asunto: "Otro" }]] }, "No debe llegar aquí."]);
  await new Promise((seguir) => setTimeout(seguir, 2000));
  await ocupado.query("COMMIT");
  ocupado.release();
  r = await enCurso;
  const { rows } = await base.query<{ n: number }>("SELECT count(*)::int AS n FROM tickets");
  revisar("una acción en curso se deja terminar, y después no empieza nada más", {
    "responde 504 cuando termina": r.http === 504 && performance.now() - inicio >= 2000,
    "la confirma": r.acciones.length === 1 && r.acciones[0]!.id === "TIC-006",
    "un solo ticket nuevo": rows[0]!.n === 6,
    "no preguntó otra vez": loRecibido().peticiones.length === 1,
  }, r);

  // Lo mismo con una consulta: esa sí se corta.
  const bloqueo = await base.connect();
  await bloqueo.query("BEGIN");
  await bloqueo.query("LOCK TABLE envios IN ACCESS EXCLUSIVE MODE");
  r = await chat("USR-001", MIS_ENVIOS, []);
  await bloqueo.query("COMMIT");
  bloqueo.release();
  revisar("una consulta en curso se cancela", { "responde 504": r.http === 504 && r.detalle.camino === "directa", "lo dice": r.detalle.llamadas[0]?.resultado === "cancelada" }, r);
  config.LIMITE_SEGUNDOS = segundos;

  await reiniciarBaseDeEvals();
  const { conversacion_id } = await chat("USR-001", "Hola", ["Hola."]);
  await base.query("UPDATE mensajes SET tokens_entrada = $1, tokens_salida = 0", [config.LIMITE_TOKENS - 1]);
  const local = config.LLM_BASE_URL;
  config.LLM_BASE_URL = URL_DE_PAGA;
  const antes = await chat("USR-001", "Hola", ["Todavía cabe."], { conversacion_id });
  const agotada = await chat("USR-001", "Hola", ["No debe llegar aquí."], { conversacion_id });
  const nadaSeUso = sinModelo();
  const directa = await chat("USR-001", MIS_ENVIOS, [], { conversacion_id });
  const nueva = await chat("USR-001", PREGUNTA, [RESPUESTA]);
  const guardada = await chat("USR-002", PREGUNTA, []);
  config.LLM_BASE_URL = local;
  revisar("con un modelo de paga, una conversación que llega a su límite pide empezar otra", {
    "antes sí contesta": uso(antes, "modelo"),
    "responde 409 sin usar el modelo": agotada.http === 409 && agotada.error!.includes("Empieza una conversación nueva") && agotada.detalle.camino === null && nadaSeUso,
    "la consulta directa sigue": uso(directa, "directa"),
    "una conversación nueva y la caché también": uso(nueva, "modelo") && uso(guardada, "cache"),
  }, { antes, agotada, directa, nueva, guardada });
  r = await chat("USR-001", "Hola", ["Sigue."], { conversacion_id });
  revisar("con el modelo en esta computadora no hay límite de tokens", { "contesta": uso(r, "modelo") && r.respuesta === "Sigue." }, r);
}
