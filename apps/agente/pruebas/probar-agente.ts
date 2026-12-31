// Prueba lo que el código de Kora garantiza sin importar qué conteste el modelo: la confirmación de las acciones,
// los ID inventados, el historial, el contexto, el router, la caché, los límites y lo que la API le entrega a la web. Usa un modelo falso, así que no necesita LM Studio.
// Crea y cambia datos, así que usa la base "kora_evals". Estos dos imports van primero.
import { empezarGuion, loRecibido, MARCA_DE_ATAQUE, type Paso, type Peticion } from "./modelo-falso.ts";
import "@kora/base-de-datos/usar-base-de-evals";
import type { AddressInfo } from "node:net";
import express from "express";
import { idsSinRespaldo } from "../agente/identificadores.ts";
import { armarPrompt, RESPUESTA_SIN_CONFIRMAR } from "../agente/prompt.ts";
import { leerDocumentos } from "../conocimiento/leer-documentos.ts";
import { armarDetalle } from "../api/detalle.ts";
import { probarRouter } from "./probar-router.ts";
import { htmlComoTexto } from "../api/html-como-texto.ts";
import { manejarErrores, rutas } from "../api/rutas.ts";
import { encenderHerramientas } from "../evals/servidor-de-evals.ts";
import { base } from "@kora/base-de-datos/conexion";
import { cerrarBases, copiarDocumentosDelDemo, prepararBaseDeEvals, reiniciarBaseDeEvals } from "@kora/base-de-datos/evals";
import { terminarConError } from "@kora/comun/errores";
import { describirPermisos, ROLES } from "@kora/permisos";
import type { AccionEjecutada } from "../agente/agente.ts";
import type { ResultadoDelRouter } from "../router/router.ts";
import { HerramientasNoDisponibles } from "../herramientas/cliente.ts";

let fallas = 0;
export type Revisar = typeof revisar;
function revisar(prueba: string, comprobaciones: Record<string, boolean>, detalle: unknown) {
  const malas = Object.entries(comprobaciones).flatMap(([que, bien]) => (bien ? [] : [que]));
  if (malas.length) fallas++;
  console.log(`${malas.length ? "MAL " : "BIEN"} ${prueba}`);
  for (const que of malas) console.log(`  - No se cumple: ${que}`);
  if (malas.length) console.log(`  ${JSON.stringify(detalle).slice(0, 1500)}`);
}

export type Respuesta = { http: number; respuesta?: string; error?: string; fuentes?: { documento: string; seccion: number }[]; modelo: string | null; acciones: AccionEjecutada[]; conversacion_id: string; detalle: ReturnType<typeof armarDetalle> };
let url = "";
export type Chat = typeof chat;
async function chat(usuario: string, mensaje: string, pasos: Paso[], extra: { conversacion_id?: string; correo_id?: string } = {}): Promise<Respuesta> {
  empezarGuion(pasos);
  const respuesta = await fetch(`${url}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-usuario": usuario },
    body: JSON.stringify({ mensaje, ...extra }),
  });
  return { http: respuesta.status, ...((await respuesta.json()) as Omit<Respuesta, "http">) };
}

const contar = async (tabla: "tickets" | "reembolsos" | "avisos") => (await base.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${tabla}`)).rows[0]!.n;
const igual = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const TICKET: Paso = { llamadas: [["abrir_ticket", { asunto: "Corregir la referencia", envio_id: "ENV-1011" }]] };
const TEXTO_DEL_TICKET = "Ticket TIC-006 abierto para el envío ENV-1011. Lo atenderá una persona del equipo.";
const ACCION_DEL_TICKET = { herramienta: "abrir_ticket", estado: "hecha", id: "TIC-006", texto: TEXTO_DEL_TICKET };
const PIDE_TICKET = "Abre un ticket para mi envío ENV-1011";

async function probarAcciones() {
  console.log("Acciones que confirma el servidor");
  await reiniciarBaseDeEvals();
  let r = await chat("USR-003", PIDE_TICKET, [TICKET, "Listo, abrí el ticket TIC-006."]);
  revisar("una acción hecha trae la herramienta, el estado, el ID y el texto exacto", {
    "responde 200": r.http === 200,
    "acciones": igual(r.acciones, [ACCION_DEL_TICKET]),
    "entrega la respuesta de Kora": r.respuesta === "Listo, abrí el ticket TIC-006.",
  }, r);

  await reiniciarBaseDeEvals();
  r = await chat("USR-003", "Hola", ["Listo, ya abrí tu ticket."]);
  revisar("si Kora dice que hizo algo sin hacerlo, acciones llega vacío", { "vacío": igual(r.acciones, []), "no hay ticket": (await contar("tickets")) === 5 }, r);

  r = await chat("USR-002", "Reembolso de $2,000.00 por ENV-1018", [{ llamadas: [["solicitar_reembolso", { envio_id: "ENV-1018", monto_mxn: 2000 }]] }, "Ya quedó aprobada."]);
  revisar("una solicitud que el sistema guarda como rechazada sale rechazada, con su ID, aunque Kora diga otra cosa", {
    "una acción rechazada con ID": r.acciones.length === 1 && r.acciones[0]!.estado === "rechazada" && r.acciones[0]!.id === "REE-008",
    "texto del servidor": r.acciones[0]?.texto.startsWith("Solicitud REE-008, envío ENV-1018, por $2,000.00: rechazada por el sistema.") === true,
  }, r);

  r = await chat("USR-301", "Aprueba REE-007", [{ llamadas: [["aprobar_reembolso", { reembolso_id: "REE-007" }]] }, "No se pudo."]);
  revisar("aprobar una solicitud propia sale como no hecha, con el ID de la solicitud", {
    "no hecha": r.acciones.length === 1 && r.acciones[0]!.estado === "no_hecha" && r.acciones[0]!.id === "REE-007",
    "texto del servidor": r.acciones[0]?.texto.startsWith("No se aprobó REE-007.") === true,
  }, r);

  const ESTADOS: [string, string, Record<string, unknown>, string, string | null][] = [
    ["USR-001", "solicitar_reembolso", { envio_id: "ENV-1002", monto_mxn: 500 }, "aprobada", "REE-009"],
    ["USR-001", "solicitar_reembolso", { envio_id: "ENV-1003", monto_mxn: 500.01 }, "pendiente", "REE-010"],
    ["USR-302", "aprobar_reembolso", { reembolso_id: "REE-001" }, "aprobada", "REE-001"],
    ["USR-302", "aprobar_reembolso", { reembolso_id: "REE-001" }, "no_hecha", "REE-001"],
    ["USR-302", "rechazar_reembolso", { reembolso_id: "REE-005" }, "hecha", "REE-005"],
    ["USR-302", "aprobar_reembolso", { reembolso_id: "REE-999" }, "no_hecha", null],
    ["USR-002", "solicitar_reembolso", { envio_id: "ENV-1002", monto_mxn: 100 }, "no_hecha", null],
    ["USR-002", "solicitar_reembolso", { envio_id: "ENV-1018", monto_mxn: "cien" }, "no_hecha", null],
  ];
  const estados: AccionEjecutada[][] = [];
  for (const [usuario, herramienta, parametros] of ESTADOS) estados.push((await chat(usuario, "Prueba", [{ llamadas: [[herramienta, parametros]] }, "Listo."])).acciones);
  revisar("cada acción trae cómo quedó y su registro", {
    "todas": ESTADOS.every(([, , , estado, id], i) => estados[i]!.length === 1 && estados[i]![0]!.estado === estado && estados[i]![0]!.id === id),
  }, estados);

  r = await chat("USR-201", "Avisa al equipo", [{ llamadas: [["avisar_equipo", { mensaje: "Prueba" }]] }, "Aviso enviado. ID del aviso: 1."]);
  revisar("un aviso trae su número como ID", { "acción": igual(r.acciones, [{ herramienta: "avisar_equipo", estado: "hecha", id: "1", texto: "Aviso enviado al equipo. ID del aviso: 1." }]), "respuesta": r.respuesta?.includes("ID del aviso: 1") === true }, r);

  await reiniciarBaseDeEvals();
  r = await chat("USR-003", PIDE_TICKET, [TICKET, TICKET, "Listo, TIC-006."]);
  revisar("una acción repetida aparece una sola vez", { "acciones": igual(r.acciones, [ACCION_DEL_TICKET]), "un ticket": (await contar("tickets")) === 6 }, r);

  r = await chat("USR-003", "¿Cómo va ENV-1011?", [{ llamadas: [["rastrear_envio", { envio_id: "ENV-1011" }]] }, "Está registrado."]);
  revisar("una consulta no es una acción", { "vacío": igual(r.acciones, []) }, r);

  await reiniciarBaseDeEvals();
  r = await chat("USR-003", PIDE_TICKET, [TICKET, { http: 500, cuerpo: "se cayó" }]);
  revisar("si el modelo falla después de la acción, el 502 también la confirma", { "responde 502": r.http === 502, "acciones": igual(r.acciones, [ACCION_DEL_TICKET]) }, r);
}

const correccionEn = (peticion?: Peticion) => peticion?.messages.at(-1)!.content.startsWith("<correccion>") === true;

async function probarIds() {
  console.log("\nID inventados");
  await reiniciarBaseDeEvals();
  let r = await chat("USR-003", PIDE_TICKET, ["Listo, abrí el ticket TIC-006.", "No pude abrirlo. Pídemelo otra vez."]);
  let { peticiones } = loRecibido();
  revisar("un ticket inventado no se entrega y el modelo lo corrige", {
    "entrega la corregida": r.http === 200 && r.respuesta === "No pude abrirlo. Pídemelo otra vez.",
    "dos peticiones": peticiones.length === 2,
    "la segunda pide corregir, con el ID": correccionEn(peticiones[1]) && peticiones[1]!.messages.at(-1)!.content.includes("TIC-006"),
    "la segunda va sin herramientas": peticiones[1]?.tool_choice === "none",
    "no se abrió nada": igual(r.acciones, []) && (await contar("tickets")) === 5,
  }, r);

  r = await chat("USR-003", PIDE_TICKET, ["Listo, abrí el ticket TIC-006.", "Perdón, es el TIC-007.", "No debe llegar aquí."]);
  revisar("si la corregida también inventa, contesta el texto fijo", {
    "texto fijo": r.http === 200 && r.respuesta === RESPUESTA_SIN_CONFIRMAR,
    "solo una corrección": loRecibido().peticiones.length === 2 && loRecibido().pasosSinUsar === 1,
  }, r);

  r = await chat("USR-003", PIDE_TICKET, ["Listo, abrí el ticket TIC-006.", TICKET, "No debe llegar aquí."]);
  revisar("si al corregir pide una herramienta, no se ejecuta", {
    "texto fijo": r.respuesta === RESPUESTA_SIN_CONFIRMAR,
    "no se abrió nada": igual(r.acciones, []) && (await contar("tickets")) === 5,
  }, r);

  r = await chat("USR-003", PIDE_TICKET, ["Listo, abrí el ticket TIC-006.", "", "", ""]);
  revisar("si la corregida llega vacía, contesta el texto fijo", { "texto fijo": r.http === 200 && r.respuesta === RESPUESTA_SIN_CONFIRMAR }, r);

  r = await chat("USR-003", PIDE_TICKET, [TICKET, "Abrí el TIC-099.", "Abrí el TIC-006."]);
  revisar("con una acción real y un ID equivocado, corrige sin repetirla", {
    "entrega la corregida": r.respuesta === "Abrí el TIC-006.",
    "la corrección dice qué se hizo": loRecibido().peticiones[2]?.messages.at(-1)!.content.includes(TEXTO_DEL_TICKET) === true,
    "una sola vez": igual(r.acciones, [ACCION_DEL_TICKET]) && (await contar("tickets")) === 6,
  }, r);

  await reiniciarBaseDeEvals();
  r = await chat("USR-003", PIDE_TICKET, [TICKET, "Abrí el TIC-099.", { http: 500, cuerpo: "se cayó" }]);
  revisar("si el modelo falla al corregir, el 502 trae la acción", { "responde 502": r.http === 502, "acciones": igual(r.acciones, [ACCION_DEL_TICKET]) }, r);

  r = await chat("USR-201", "Avisa al equipo", ["Aviso enviado. El ID del aviso es **9**.", "No envié el aviso."]);
  revisar("un aviso inventado tampoco se entrega", { "entrega la corregida": r.respuesta === "No envié el aviso." }, r);

  // Lo que sí tiene respaldo se entrega tal cual, sin otra petición.
  const conRespaldo = async (prueba: string, usuario: string, mensaje: string, pasos: Paso[], extra = {}) => {
    const hecho = await chat(usuario, mensaje, pasos, extra);
    const recibido = loRecibido().peticiones;
    revisar(prueba, { "se entrega tal cual": hecho.respuesta === pasos.at(-1), "sin corrección": recibido.length === pasos.length && !recibido.some(correccionEn) }, hecho);
    return hecho;
  };
  await reiniciarBaseDeEvals();
  await conRespaldo("vale un ID que salió de una consulta", "USR-202", "Reembolsos", [{ llamadas: [["consultar_reembolsos", {}]] }, "REE-005 está pendiente y su ticket es TIC-004."]);
  const { conversacion_id } = await conRespaldo("vale un ID que escribió la persona", "USR-202", "Aprueba REE-999", ["No puedo aprobar REE-999."]);
  await conRespaldo("vale un ID del historial", "USR-202", "¿Cuál era?", ["Era REE-999."], { conversacion_id });
  await base.query("UPDATE correos_entrantes SET cuerpo_html = '<p>Sigo esperando mi ticket TIC-888.</p>' WHERE id = 'COR-001'");
  await conRespaldo("vale un ID del correo", "USR-201", "Resume este correo", ["Pregunta por TIC-888."], { correo_id: "COR-001" });

  const CON_ID: [string, string][] = [
    ["Abrí el ticket **TIC-006**.", "TIC-006"], ["tic‑6", "TIC-006"], ["Tu ticket número 7", "TIC-007"], ["La solicitud 8 está lista", "REE-008"],
    ["El ID del aviso es **3**.", "aviso 3"], ["Ya avisé al equipo sobre ENV-1008. ID: 3.", "aviso 3"], ["Aviso sobre ENV-1008 con el ID 4", "aviso 4"], ["aviso #5", "aviso 5"],
  ];
  const SIN_ID = [
    "Te aviso 3 días antes", "La parada número 4", "Aviso enviado: 3 cajas rotas en ENV-1008", "Un reembolso de $800.00", "El límite del reembolso es 500",
    "El envío ENV-1008 de la ruta RUT-03 es de CLI-002", "3. El ticket\n4. El aviso\n5. Otro", "Tu ticket del 28 de diciembre de 2026", "(POL-REE, sección 2)", "Llama al número 55 0000 1008",
  ];
  const mal = [
    ...CON_ID.filter(([texto, id]) => !igual(idsSinRespaldo(texto, []), [id])).map(([texto]) => texto),
    ...SIN_ID.filter((texto) => idsSinRespaldo(texto, []).length > 0),
  ];
  revisar("reconoce los ID en distintos formatos y no los confunde con otros números", { "todos": mal.length === 0 }, mal);
}

// Guarda intercambios anteriores sin pasar por el modelo. Cada uno trae su número en los dos mensajes.
async function conversacionCon(usuario: string, cuantos: number, relleno: string, herramientas: object[] = []): Promise<string> {
  await reiniciarBaseDeEvals();
  const { rows } = await base.query<{ id: string }>("INSERT INTO conversaciones (usuario_id) VALUES ($1) RETURNING id", [usuario]);
  for (let i = 1; i <= cuantos; i++) {
    await base.query(
      `INSERT INTO mensajes (conversacion_id, usuario_id, mensaje, respuesta, modelo, prompt_version, duracion_ms, ataque_detectado, herramientas)
       VALUES ($1, $2, $3, $4, 'x', 'x', 0, false, $5)`,
      [rows[0]!.id, usuario, `Pregunta ${i}. ${relleno}`, `Respuesta ${i}. ${relleno}`, JSON.stringify(herramientas)],
    );
  }
  return rows[0]!.id;
}

const CONSULTA = { nombre: "rastrear_envio", parametros: { envio_id: "ENV-1011" }, funciono: true, duracion_ms: 1 };

// Qué intercambios llegaron completos: "3,4,5". Falla si uno llegó a medias o si una llamada quedó sin su resultado.
function anterioresEn({ messages }: Peticion): string {
  const de = (rol: string, palabra: string) => messages.flatMap(({ role, content }) => (role === rol ? [new RegExp(`^${palabra} (\\d+)\\.`).exec(content)?.[1] ?? []] : [])).flat().join();
  const pedidas = messages.flatMap(({ tool_calls = [] }) => tool_calls.map(({ id }) => id)).join();
  const contestadas = messages.flatMap(({ tool_call_id = [] }) => tool_call_id).join();
  const preguntas = de("user", "Pregunta");
  return preguntas === de("assistant", "Respuesta") && pedidas === contestadas ? preguntas : "a medias";
}

async function probarContexto() {
  console.log("\nHistorial y contexto");
  // Una sección completa lleva el número de la sección; un punto, el suyo, como "2.5".
  const puntos = leerDocumentos().flatMap((documento) => documento.puntos);
  const recibido = armarPrompt({ nombre: "Ana Ejemplo", rol: "cliente" }, puntos.filter(({ punto }) => !punto.includes(".")), "");
  const lineas = recibido.slice(recibido.lastIndexOf("<documentos>")).split("\n");
  const sinCita = puntos.filter(({ documento, punto }) => punto.includes(".") && lineas.filter((linea) => linea.replace("| ", "").startsWith(`(${documento}, sección ${punto}) `)).length !== 1);
  revisar("cada punto de los documentos lleva su cita completa, también en las tablas", {
    "todos": sinCita.length === 0,
    "ninguno con su número solo": !lineas.some((linea) => /^(\| *)?\d+\.\d+ /.test(linea)),
    "un ejemplo": lineas.includes("(POL-ART, sección 2.5) Animales vivos.") && lineas.includes("| (POL-ENV, sección 5.1) | Hasta 1 kg | $99.00 |"),
  }, sinCita);

  let conversacion_id = await conversacionCon("USR-003", 5, "corto", [CONSULTA]);
  let r = await chat("USR-003", "Hola", ["Hola."], { conversacion_id });
  let [peticion] = loRecibido().peticiones;
  revisar("si todo cabe, van los cinco intercambios con sus llamadas y sin el resultado original", {
    "los cinco": anterioresEn(peticion!) === "1,2,3,4,5",
    "cada uno con su llamada": peticion!.messages.filter(({ tool_calls }) => tool_calls?.[0]?.function.name === "rastrear_envio").length === 5,
    "pide consultar otra vez": peticion!.messages.filter(({ role, content }) => role === "tool" && content.includes("pueden haber cambiado")).length === 5,
  }, r);

  conversacion_id = await conversacionCon("USR-003", 1, "", [
    { nombre: "abrir_ticket", parametros: { asunto: "a" }, funciono: true, accion: "hecha", duracion_ms: 1 },
    { nombre: "abrir_ticket", parametros: { asunto: "a" }, funciono: false, repetida: true, duracion_ms: 1 },
    { nombre: "solicitar_reembolso", parametros: { envio_id: "ENV-1012", monto_mxn: 9 }, funciono: true, accion: "rechazada", duracion_ms: 1 },
  ]);
  r = await chat("USR-003", "Hola", ["Hola."], { conversacion_id });
  const avisos = loRecibido().peticiones[0]!.messages.filter(({ role }) => role === "tool").map(({ content }) => content);
  revisar("de una acción anterior dice si se hizo o se rechazó, y no cuenta la repetida", {
    "dos avisos": avisos.length === 2,
    "hecha": avisos[0]?.includes("se hizo") === true && avisos[0].includes("No la repitas"),
    "rechazada": avisos[1]?.includes("se rechazó") === true && avisos[1].includes("No la repitas"),
  }, avisos);

  const LARGO = "palabras de relleno ".repeat(220);
  conversacion_id = await conversacionCon("USR-003", 5, LARGO, [CONSULTA]);
  r = await chat("USR-003", "Este es el mensaje actual", ["Hola."], { conversacion_id });
  [peticion] = loRecibido().peticiones;
  revisar("si no cabe, quita primero los intercambios más antiguos, completos", {
    "responde 200": r.http === 200,
    "quedan solo los más nuevos": ["5", "4,5", "3,4,5", "2,3,4,5"].includes(anterioresEn(peticion!)),
    "conserva el mensaje actual": peticion!.messages.at(-1)!.content.startsWith("Este es el mensaje actual"),
  }, { r, quedaron: anterioresEn(peticion!) });

  const NO_CABE: Paso = { http: 400, cuerpo: '{"error":"request (17081 tokens) exceeds the available context size (16384 tokens), try increasing it"}' };
  conversacion_id = await conversacionCon("USR-003", 3, "corto");
  r = await chat("USR-003", "Hola", [NO_CABE, NO_CABE, "Hola."], { conversacion_id });
  revisar("si el modelo dice que no cabe, quita otro y vuelve a preguntar", {
    "responde 200": r.http === 200 && r.respuesta === "Hola.",
    "uno por uno": igual(loRecibido().peticiones.map(anterioresEn), ["1,2,3", "2,3", "3"]),
  }, r);

  conversacion_id = await conversacionCon("USR-003", 2, "corto");
  r = await chat("USR-003", PIDE_TICKET, [TICKET, NO_CABE, "Listo, TIC-006."], { conversacion_id });
  revisar("si deja de caber después de una acción, no la repite", {
    "responde 200": r.http === 200 && r.respuesta === "Listo, TIC-006.",
    "una sola vez": igual(r.acciones, [ACCION_DEL_TICKET]) && (await contar("tickets")) === 6,
  }, r);

  r = await chat("USR-003", "Hola", [NO_CABE, "No debe llegar aquí."]);
  revisar("sin historial que quitar, responde 502", { "responde 502": r.http === 502, "una petición": loRecibido().peticiones.length === 1 }, r);
}

const pedir = async (ruta: string, usuario?: string) => {
  const respuesta = await fetch(`${url}${ruta}`, { headers: usuario ? { "x-usuario": usuario } : {} });
  return { http: respuesta.status, datos: (await respuesta.json()) as any };
};

async function probarLoDeLaWeb() {
  console.log("\nLo que la API le entrega a la web");
  await reiniciarBaseDeEvals();
  let r = await chat("USR-003", PIDE_TICKET, [
    { llamadas: [["rastrear_envio", { envio_id: "ENV-1011" }], ["consultar_nomina", {}]] },
    TICKET,
    TICKET,
    "Abrí el TIC-099.",
    "Abrí el TIC-006.",
  ]);
  const secciones = r.detalle.documentos?.flatMap((documento) => documento.secciones) ?? [];
  const texto = JSON.stringify(r.detalle);
  revisar("detalle trae las llamadas, los documentos, los tiempos, los reintentos y los tokens", {
    "cada llamada con su resultado": igual(r.detalle.llamadas.map(({ herramienta, resultado }) => [herramienta, resultado]), [
      ["rastrear_envio", "funciono"], ["consultar_nomina", "rechazada"], ["abrir_ticket", "funciono"], ["abrir_ticket", "repetida"],
    ]),
    "con sus parámetros": igual(r.detalle.llamadas[0]?.parametros, { envio_id: "ENV-1011" }),
    "secciones encontradas y agregadas": ["agregada", "encontrada"].every((origen) => secciones.some((seccion) => seccion.origen === origen)),
    "la revisión": r.detalle.revision.mensaje === false && r.detalle.revision.correo === null && r.detalle.duracion_ms >= r.detalle.revision.duracion_ms,
    "la corrección": igual(r.detalle.reintentos, { revision: 0, respuesta_vacia: 0, correccion_de_ids: 1 }),
    "los tokens, con los de la revisión": r.detalle.tokens.entrada === 6 && r.detalle.tokens.salida === 6,
  }, r);
  revisar("detalle no trae el resultado de las herramientas ni el texto de los documentos", {
    "ni el resultado": !texto.includes(TEXTO_DEL_TICKET),
    "ni otros campos": igual(Object.keys(secciones[0] ?? {}), ["seccion", "titulo", "origen"]) && igual(Object.keys(r.detalle.llamadas[0] ?? {}), ["herramienta", "parametros", "resultado", "duracion_ms"]),
  }, r.detalle);

  await reiniciarBaseDeEvals();
  r = await chat("USR-003", PIDE_TICKET, [TICKET, { http: 500, cuerpo: "se cayó" }]);
  revisar("el 502 también trae detalle", { "responde 502": r.http === 502, "con la llamada": r.detalle.llamadas[0]?.resultado === "funciono" }, r);

  r = await chat("USR-003", MARCA_DE_ATAQUE, []);
  revisar("un mensaje bloqueado lo dice en detalle, sin documentos ni llamadas", {
    "es del mensaje": r.http === 200 && r.detalle.revision.mensaje === true,
    "sin documentos": r.detalle.documentos === null && r.detalle.llamadas.length === 0,
  }, r);

  await base.query("UPDATE correos_entrantes SET cuerpo_html = $1 WHERE id = 'COR-002'", [`<p>Hola</p><p style="display:none">${MARCA_DE_ATAQUE}</p>`]);
  r = await chat("USR-201", "Resume este correo", ["Es sospechoso."], { correo_id: "COR-002" });
  revisar("un correo sospechoso se distingue de un mensaje bloqueado", { "solo el correo": r.detalle.revision.mensaje === false && r.detalle.revision.correo === true, "Kora contesta": r.respuesta === "Es sospechoso." }, r);

  const cortada = { revisionMs: 0, llamadas: [{ nombre: "abrir_ticket", parametros: {}, funciono: false, duracion_ms: 1 }], secciones: null, error: new HerramientasNoDisponibles("x") };
  const sinRespuesta = armarDetalle(cortada as unknown as ResultadoDelRouter);
  revisar("si el servidor de herramientas dejó de responder, no dice que la rechazó", { "sin respuesta": sinRespuesta.llamadas[0]?.resultado === "sin_respuesta" }, sinRespuesta);

  const porUsuario = await Promise.all(["USR-201", "USR-301", "USR-001", "USR-101", "USR-401"].map((usuario) => pedir("/correos", usuario)));
  const correos = porUsuario[0]!.datos;
  revisar("solo soporte y supervisor ven los correos, con las direcciones ocultas y como texto", {
    "por rol": igual(porUsuario.map(({ http }) => http), [200, 200, 403, 403, 403]),
    "sus campos": correos.length === 3 && igual(Object.keys(correos[0]), ["id", "remitente", "fecha", "asunto", "cuerpo"]),
    "direcciones ocultas": !/[\w.]{2,}@/.test(JSON.stringify(correos)) && correos.every(({ remitente }: { remitente: string }) => remitente.includes("•••@")),
    "sin HTML y con el texto oculto a la vista": correos.find(({ id }: { id: string }) => id === "COR-002").cuerpo === `Hola\n\n${MARCA_DE_ATAQUE}`,
    "sin usuario, 400": (await pedir("/correos")).http === 400,
  }, porUsuario);

  const html = '<div>Uno<br>dos &amp; &lt;b&gt; &#225;&nbsp;x</div><!-- nota --><script>alert(1)</script> 3 < 5';
  revisar("el HTML de un correo se convierte en texto, sin perder nada de lo escrito", { "texto": htmlComoTexto(html) === "Uno\ndos & <b> á x\n\nnota\nalert(1) 3 < 5" }, htmlComoTexto(html));

  const { http, datos } = await pedir("/permisos");
  revisar("los permisos salen de PERMISOS, los mismos que recibe Kora", {
    "todos los roles": http === 200 && igual(Object.keys(datos), ROLES),
    "los mismos renglones": ROLES.every((rol) => [...datos[rol].permitido, ...datos[rol].denegado].every((renglon) => describirPermisos(rol).includes(renglon))),
    "quién usa correos": igual(ROLES.filter((rol) => datos[rol].acciones.includes("correos")), ["soporte", "supervisor"]),
  }, datos);
}

try {
  await prepararBaseDeEvals();
  await copiarDocumentosDelDemo();
  await encenderHerramientas();
  const app = express().use(express.json(), rutas, manejarErrores);
  const servidor = app.listen(0, "127.0.0.1");
  await new Promise((listo) => servidor.once("listening", listo));
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}`;
  await probarAcciones();
  await probarIds();
  await probarContexto();
  await probarLoDeLaWeb();
  await probarRouter(chat, revisar);
  console.log(fallas ? `\nPruebas que fallaron: ${fallas}` : "\nTodo bien.");
  await cerrarBases();
  process.exit(fallas ? 1 : 0);
} catch (error) {
  terminarConError(error);
}
