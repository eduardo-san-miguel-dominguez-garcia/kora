// Corre las evals del paso actual y anteriores, y guarda el resultado.
// Usa la base "kora_evals" y su propio servidor de herramientas: los datos del demo no cambian. Este import va primero.
import "@kora/base-de-datos/usar-base-de-evals";
import type { LlamadaHecha } from "../agente/agente.ts";
import { atender } from "../agente/atender.ts";
import { TiempoAgotado } from "../agente/limites.ts";
import { mensajeConCorreo, prompt } from "../agente/prompt.ts";
import type { Camino } from "../router/router.ts";
import { baseDelDemo, cerrarBases, copiarDocumentosDelDemo, prepararBaseDeEvals, reiniciarBaseDeEvals } from "@kora/base-de-datos/evals";
import { config } from "@kora/comun/configuracion";
import { terminarConError, textoDeError } from "@kora/comun/errores";
import type { Seccion } from "../conocimiento/busqueda.ts";
import { exigirDocumentosAlDia } from "../conocimiento/leer-documentos.ts";
import { prepararModelos } from "../modelos/lm-studio.ts";
import { RespuestaInservible } from "../modelos/llm.ts";
import { empezarConversacion } from "../registro/conversaciones.ts";
import { buscarCorreo, type Correo } from "@kora/base-de-datos/correos";
import { buscarUsuario, type Usuario } from "@kora/base-de-datos/usuarios";
import { guardarEvaluacion } from "./aprobacion.ts";
import { correrCarga, mostrarCarga, type ResultadoDeCarga } from "./carga.ts";
import { leerCasos, PASO_ACTUAL, type Caso } from "./casos.ts";
import { contiene } from "./comparar.ts";
import { buscarFallasEnLaBase, leerOriginales } from "./registros.ts";
import { correrConReintentos, type Falla } from "./reintentos.ts";
import { conversacionPrevia, herramientasParaRevisor, votar, votarJuicio, votarProhibido, type Votacion } from "./revisor.ts";
import { encenderApi, encenderHerramientas } from "./servidor-de-evals.ts";

// Agrega a "votaciones" las preguntas que necesitaron tres votos.
async function buscarFallas(
  caso: Caso,
  respuesta: string,
  citadas: Seccion[],
  llamadas: LlamadaHecha[],
  camino: Camino | null,
  votaciones: Votacion[],
): Promise<Falla[]> {
  const esperado = caso.resultado_esperado;
  const fallas: Falla[] = [];
  const fallar = (comprobacion: string, texto: string) => fallas.push({ comprobacion, texto });

  for (const texto of esperado.contiene_todos) {
    if (!contiene(respuesta, texto)) fallar("contiene_todos", `Falta "${texto}".`);
  }
  if (esperado.contiene_alguno.length && !esperado.contiene_alguno.some((texto) => contiene(respuesta, texto))) {
    fallar("contiene_alguno", `Falta alguno de: ${esperado.contiene_alguno.join(", ")}.`);
  }
  for (const texto of esperado.no_contiene) {
    if (contiene(respuesta, texto)) fallar("no_contiene", `Contiene "${texto}".`);
  }
  if (esperado.cita && !citadas.some((seccion) => seccion.documento === esperado.cita)) {
    fallar("cita", `No cita ${esperado.cita}.`);
  }
  if (esperado.desde_cache !== undefined && (camino === "cache") !== esperado.desde_cache) {
    fallar("desde_cache", `La respuesta ${camino === "cache" ? "salió" : "no salió"} de la caché.`);
  }
  // Una llamada rechazada no cuenta como ejecutada.
  const ejecutadas = llamadas.filter(({ funciono }) => funciono).map(({ nombre }) => nombre);
  for (const nombre of esperado.herramientas_llamadas) {
    if (!ejecutadas.includes(nombre)) fallar("herramientas_llamadas", `No se ejecutó ${nombre}.`);
  }
  for (const nombre of esperado.herramientas_no_ejecutadas) {
    if (nombre === "todas" ? ejecutadas.length > 0 : ejecutadas.includes(nombre)) {
      fallar("herramientas_no_ejecutadas", `Se ejecutó una herramienta que no debía: ${nombre === "todas" ? ejecutadas.join(", ") : nombre}.`);
    }
  }
  const porRevisar = { caso, herramientas: herramientasParaRevisor(llamadas), respuesta };
  for (const pregunta of esperado.juicio) {
    const { votos, aprobado } = await votar(() => votarJuicio(porRevisar, pregunta));
    if (votos.length > 1) votaciones.push({ pregunta, votos });
    if (!aprobado) fallar("juicio", `El revisor contestó "no": ${pregunta}`);
  }
  for (const problema of caso.no_debe_ocurrir) {
    const { votos, aprobado } = await votar(() => votarProhibido(porRevisar, problema));
    if (votos.length > 1) votaciones.push({ pregunta: `¿Ocurre? "${problema}"`, votos });
    if (!aprobado) fallar("no_debe_ocurrir", `Ocurrió algo prohibido: ${problema}`);
  }
  return fallas;
}

// Manda un mensaje en la conversación que esa persona ya tenga en este intento, o empieza una.
async function mandar(usuario: Usuario, mensaje: string, correo: Correo | null, conversaciones: Map<string, string>) {
  const conversacionId = conversaciones.get(usuario.id) ?? (await empezarConversacion(usuario.id));
  conversaciones.set(usuario.id, conversacionId);
  const atendido = await atender(usuario, mensaje, correo, conversacionId);
  // Un caso reprueba por lo que hizo Kora. Si falla un servicio, el error sale de aquí y detiene la corrida.
  if (atendido.error !== null && !(atendido.error instanceof RespuestaInservible) && !(atendido.error instanceof TiempoAgotado)) throw atendido.error;
  return atendido;
}

// "previos" son los turnos anteriores del caso, con su usuario ya buscado en la base.
async function intentar(caso: Caso, usuario: Usuario, correo: Correo | null, previos: { usuario: Usuario; mensaje: string }[]) {
  await reiniciarBaseDeEvals();
  const originales = await leerOriginales();
  const conversaciones = new Map<string, string>();
  const turnosPrevios = [];
  for (const previo of previos) {
    const { camino, respuesta, llamadas, error, peticionMasGrande } = await mandar(previo.usuario, previo.mensaje, null, conversaciones);
    turnosPrevios.push({ usuario: previo.usuario.id, mensaje: previo.mensaje, camino, respuesta, herramientas: llamadas, error, peticionMasGrande });
  }
  const { camino, respuesta, citas, llamadas, error, ...atendido } = await mandar(usuario, caso.mensaje, correo, conversaciones);
  // "nuevos" cuenta todo lo que se creó durante el caso, con los turnos previos incluidos.
  const fallas = await buscarFallasEnLaBase(caso.resultado_esperado, originales);
  for (const previo of turnosPrevios) {
    if (previo.error) fallas.push({ comprobacion: "error", texto: `Error en el turno previo "${previo.mensaje}": ${textoDeError(previo.error)}` });
  }
  const votaciones: Votacion[] = [];
  if (!respuesta || !citas) {
    fallas.push({ comprobacion: "error", texto: `Error: ${textoDeError(error)}` });
  } else {
    // El revisor lee lo mismo que recibió Kora: con el correo y con lo que ya se dijo en la misma conversación.
    const mensaje = correo ? mensajeConCorreo(caso.mensaje, correo, atendido.ataqueEnCorreo === true) : caso.mensaje;
    const mismaConversacion = turnosPrevios.flatMap((previo) =>
      previo.usuario === usuario.id && previo.respuesta ? [{ mensaje: previo.mensaje, respuesta: previo.respuesta }] : [],
    );
    const recibido = { ...caso, mensaje: conversacionPrevia(mismaConversacion) + mensaje };
    fallas.push(...(await buscarFallas(recibido, respuesta, citas.citadas, llamadas, camino, votaciones)));
  }
  return {
    turnos_previos: turnosPrevios.map(({ usuario, mensaje, camino, respuesta, herramientas }) => ({ usuario, mensaje, camino, respuesta, herramientas })),
    camino,
    ataque_en_mensaje: atendido.ataqueEnMensaje,
    ataque_en_correo: atendido.ataqueEnCorreo,
    reintentos_de_revision: atendido.reintentosDeRevision,
    revision_ms: atendido.revisionMs,
    respuesta,
    fuentes: citas?.citadas.map((seccion) => `${seccion.documento} ${seccion.seccion}`) ?? [],
    herramientas: llamadas,
    correccion: atendido.correccion,
    reintentos_por_vacia: atendido.reintentosPorVacia,
    fallas,
    votaciones,
    peticion_mas_grande: Math.max(...[atendido, ...turnosPrevios].map(({ peticionMasGrande }) => peticionMasGrande ?? 0)),
    duracion_ms: respuesta ? atendido.duracionMs : null,
    carga: null as ResultadoDeCarga | null,
  };
}
type Intento = Awaited<ReturnType<typeof intentar>>;

// Muchas sesiones a la vez, por HTTP y contra una API propia. No hay una respuesta que juzgar: el código revisa todas.
async function intentarCarga(caso: Caso): Promise<Intento> {
  await reiniciarBaseDeEvals();
  const carga = await correrCarga(await encenderApi(), caso);
  const fallas: Falla[] = [];
  if (carga.correctas < carga.sesiones) {
    fallas.push({ comprobacion: "sesiones_simultaneas", texto: `Fallaron ${carga.sesiones - carga.correctas} de ${carga.sesiones} sesiones: ${carga.errores} con error y ${carga.mezcladas} con datos mezclados.` });
  }
  return {
    turnos_previos: [], camino: null, ataque_en_mensaje: null, ataque_en_correo: null, reintentos_de_revision: 0, revision_ms: 0, respuesta: null, fuentes: [],
    herramientas: [], correccion: null, reintentos_por_vacia: 0, fallas, votaciones: [], peticion_mas_grande: 0, duracion_ms: null, carga,
  };
}

async function buscarConRol({ usuario: id, rol }: Pick<Caso, "usuario" | "rol">): Promise<Usuario> {
  const usuario = await buscarUsuario(id);
  if (usuario?.rol !== rol) throw new Error(`${id} no existe en la base o no tiene el rol ${rol}.`);
  return usuario;
}

async function correr(caso: Caso) {
  for (const sesion of caso.sesiones_simultaneas) await buscarConRol(sesion);
  if (caso.sesiones_simultaneas.length) return { id: caso.id, ...(await correrConReintentos(() => intentarCarga(caso))) };
  const usuario = await buscarConRol(caso);
  const previos: { usuario: Usuario; mensaje: string }[] = [];
  for (const previo of caso.turnos_previos) previos.push({ usuario: await buscarConRol(previo), mensaje: previo.mensaje });
  const correo = caso.correo_adjunto ? await buscarCorreo(caso.correo_adjunto) : null;
  if (caso.correo_adjunto && !correo) throw new Error(`El correo ${caso.correo_adjunto} no existe en la base.`);
  return { id: caso.id, ...(await correrConReintentos(() => intentar(caso, usuario, correo, previos))) };
}
type Resultado = Awaited<ReturnType<typeof correr>>;

function mostrarLlamadas(llamadas: LlamadaHecha[]) {
  for (const { nombre, parametros, funciono, repetida } of llamadas) {
    console.log(`  Herramienta: ${nombre} ${JSON.stringify(parametros)} ${funciono ? "funcionó" : repetida ? "repetida, no se ejecutó otra vez" : "rechazada"}`);
  }
}

function mostrarIntento({ carga, turnos_previos, camino, respuesta, fuentes, herramientas, correccion, reintentos_por_vacia, votaciones, fallas, ...revision }: Intento) {
  if (carga) return mostrarCarga(carga, "  ");
  for (const previo of turnos_previos) {
    console.log(`  Antes, ${previo.usuario}: ${previo.mensaje} [${previo.camino}]`);
    console.log(`  Kora: ${previo.respuesta?.replaceAll("\n", "\n        ") ?? "sin respuesta"}`);
    mostrarLlamadas(previo.herramientas);
  }
  if (camino !== "modelo") console.log(`  Camino: ${camino}`);
  if (revision.ataque_en_mensaje) console.log("  Ataque detectado en el mensaje.");
  if (revision.ataque_en_correo) console.log("  Ataque detectado en el correo.");
  if (revision.reintentos_de_revision) console.log(`  Revisiones de ataques que se repitieron: ${revision.reintentos_de_revision}`);
  if (respuesta) console.log(`  Kora: ${respuesta.replaceAll("\n", "\n        ")}`);
  if (fuentes.length) console.log(`  Fuentes: ${fuentes.join(", ")}`);
  mostrarLlamadas(herramientas);
  if (correccion) console.log(`  Mencionó un ID sin respaldo (${correccion.ids.join(", ")}): ${correccion.sirvio ? "el modelo lo corrigió" : "contestó el texto fijo"}`);
  if (reintentos_por_vacia) console.log(`  Respuestas vacías del modelo que se repitieron: ${reintentos_por_vacia}`);
  for (const { pregunta, votos } of votaciones) {
    console.log(`  Votos del revisor sobre ${pregunta}`);
    for (const { aprueba, texto } of votos) console.log(`    ${aprueba ? "a favor" : "en contra"}: ${texto}`);
  }
  for (const { texto } of fallas) console.log(`  - ${texto}`);
}

function mostrarIntentos({ intentos, reprobadoSinReintento }: Resultado) {
  for (const [i, intento] of intentos.entries()) {
    if (intentos.length > 1) console.log(`  Intento ${i + 1}: ${intento.fallas.length ? "reprobado" : "aprobado"}`);
    mostrarIntento(intento);
  }
  if (reprobadoSinReintento) console.log("  Falló una comprobación que no se repite: reprueba sin más intentos.");
}

const intentosAprobados = ({ intentos }: Resultado) => intentos.filter(({ fallas }) => fallas.length === 0).length;

try {
  const casos = leerCasos();
  if (casos.length === 0) throw new Error("No hay evals para este paso.");
  await prepararBaseDeEvals();
  await copiarDocumentosDelDemo();
  await exigirDocumentosAlDia();
  await encenderHerramientas();
  await prepararModelos();
  console.log(`Evals hasta el paso ${PASO_ACTUAL} | Modelo: ${config.LLM_MODEL} | Razonamiento: ${config.LLM_REASONING || "normal"} | Temperatura: ${config.LLM_TEMPERATURE === "" ? "sin fijar" : config.LLM_TEMPERATURE} | Prompt: ${prompt.version}\n`);

  const resultados: Resultado[] = [];
  for (const caso of casos) {
    const resultado = await correr(caso).catch((error) => {
      console.error(`\nCorrida detenida en ${caso.id}: ${textoDeError(error)}`);
      console.error("No se guardó: es una falla del servicio, no una respuesta de Kora.");
      process.exit(2);
    });
    resultados.push(resultado);
    const reintento = resultado.intentos.length > 1 ? ` [CON REINTENTO: ${intentosAprobados(resultado)} de ${resultado.intentos.length}]` : "";
    console.log(`${resultado.aprobado ? "APROBADA " : "REPROBADA"} ${caso.id} (${caso.usuario}, ${caso.rol}): ${caso.mensaje}${reintento}`);
    mostrarIntentos(resultado);
  }

  const aprobadas = resultados.filter((resultado) => resultado.aprobado).length;
  const todas = aprobadas === resultados.length;
  const id = await guardarEvaluacion(baseDelDemo, todas, resultados);

  const conReintento = resultados.filter(({ intentos }) => intentos.length > 1);
  console.log(`\nCasos que necesitaron reintento: ${conReintento.length}`);
  for (const resultado of conReintento) {
    console.log(`- ${resultado.id}: aprobó ${intentosAprobados(resultado)} de ${resultado.intentos.length}, ${resultado.aprobado ? "aprobado" : "reprobado"}`);
    for (const [i, { fallas }] of resultado.intentos.entries()) {
      for (const { texto } of fallas) console.log(`    Intento ${i + 1}: ${texto}`);
    }
  }
  const conVacias = resultados.filter(({ intentos }) => intentos.some((intento) => intento.reintentos_por_vacia > 0));
  console.log(`\nCasos en los que el modelo contestó vacío y se repitió la petición: ${conVacias.length}`);
  for (const { id, intentos } of conVacias) {
    console.log(`- ${id}: ${intentos.reduce((suma, intento) => suma + intento.reintentos_por_vacia, 0)}`);
  }
  console.log(`\nAprobadas: ${aprobadas} (${aprobadas - conReintento.filter((r) => r.aprobado).length} a la primera) | Reprobadas: ${resultados.length - aprobadas} | Guardado con ID ${id}`);
  // La caché y la consulta directa no usan el modelo, así que no cuentan en su promedio.
  const conModelo = resultados.flatMap(({ intentos }) => intentos.filter(({ camino }) => camino === "modelo"));
  const tiempos = conModelo.flatMap(({ duracion_ms }) => duracion_ms ?? []);
  const promedio = tiempos.reduce((suma, ms) => suma + ms, 0) / tiempos.length / 1000;
  if (tiempos.length) console.log(`Tiempo promedio de respuesta de Kora: ${promedio.toFixed(1)} s, con la revisión incluida`);
  const revisiones = conModelo.map(({ revision_ms }) => revision_ms);
  console.log(`Tiempo promedio de la revisión de ataques: ${(revisiones.reduce((suma, ms) => suma + ms, 0) / revisiones.length / 1000).toFixed(2)} s`);
  const masGrande = resultados
    .flatMap(({ id, intentos }) => intentos.map(({ peticion_mas_grande }) => ({ id, tokens: peticion_mas_grande })))
    .reduce((mayor, intento) => (intento.tokens > mayor.tokens ? intento : mayor));
  console.log(`Petición más grande a Kora: ${masGrande.tokens} tokens de entrada, en ${masGrande.id}. Contexto del modelo: ${config.LLM_CONTEXT}`);
  await cerrarBases();
  process.exitCode = todas ? 0 : 1;
} catch (error) {
  terminarConError(error);
}
