// El ciclo completo de Kora. Lo usan igual el chat (api/) y las evals.
import { buscarSecciones, type Seccion } from "../conocimiento/busqueda.ts";
import { revisarCitas } from "../conocimiento/citas.ts";
import { conectarHerramientas, type ResultadoDeHerramienta } from "../herramientas/cliente.ts";
import { config } from "@kora/comun/configuracion";
import { correoPorRevisar, esAtaque, RESPUESTA_A_UN_ATAQUE } from "../guardrails/revision.ts";
import { PeticionMuyGrande } from "../modelos/proveedor.ts";
import { cabeEnElContexto, preguntarAlModelo, RespuestaInservible, RespuestaVacia, sumarTokens, type LlamadaPedida, type Pregunta, type RespuestaDelModelo, type Tokens, type Turno } from "../modelos/llm.ts";
import type { Intercambio } from "../registro/conversaciones.ts";
import { registrarAtaque } from "../registro/seguridad.ts";
import type { Correo } from "@kora/base-de-datos/correos";
import type { Usuario } from "@kora/base-de-datos/usuarios";
import type { EstadoDeAccion } from "../herramientas/cliente.ts";
import { TiempoAgotado } from "./limites.ts";
import { idsSinRespaldo } from "./identificadores.ts";
import { ACCION_ANTERIOR, armarPrompt, CONSULTA_ANTERIOR, conRecordatorio, hoy, mensajeConCorreo, pedirCorreccion, RESPUESTA_SIN_CONFIRMAR } from "./prompt.ts";

// En cada ronda Kora puede pedir una o varias herramientas. Después de la última tiene que contestar.
const MAXIMO_DE_RONDAS = 5;

// Si el modelo contesta vacío, se repite la misma petición hasta dos veces más.
const REINTENTOS_SI_LLEGA_VACIA = 2;

// Lo que se registra de cada herramienta. El resultado no se guarda.
export type LlamadaHecha = {
  nombre: string;
  parametros: Record<string, unknown> | null;
  funciono: boolean;
  // El modelo pidió otra vez una acción con los mismos datos y no se ejecutó.
  repetida?: true;
  // Era una consulta y se cortó por el límite de tiempo.
  cancelada?: true;
  // Solo en las acciones. Una solicitud que el sistema guardó como rechazada sí funcionó, pero quedó "rechazada".
  accion?: EstadoDeAccion;
  duracion_ms: number;
};

// Una acción que el servidor ejecutó en este mensaje, con el texto exacto que devolvió.
// "id" es null si no se hizo y no hay un registro que mostrar.
export type AccionEjecutada = { herramienta: string; estado: EstadoDeAccion; id: string | null; texto: string };

export type ResultadoDelAgente = {
  // null: la revisión falló antes de saberlo.
  ataqueEnMensaje: boolean | null;
  // null: no hay correo o su revisión falló.
  ataqueEnCorreo: boolean | null;
  reintentosDeRevision: number;
  // Cuánto de la duración total se fue en revisar.
  revisionMs: number;
  secciones: Seccion[] | null;
  llamadas: LlamadaHecha[];
  acciones: AccionEjecutada[];
  // Los ID sin respaldo que traía la primera respuesta, si por eso no se entregó, y si el modelo la corrigió bien.
  correccion: { ids: string[]; sirvio: boolean } | null;
  respuesta: string | null;
  citas: ReturnType<typeof revisarCitas> | null;
  // Cuántas veces se repitió una petición porque la respuesta llegó vacía.
  reintentosPorVacia: number;
  // La suma de la revisión, todas las rondas y todos los reintentos.
  tokensEntrada: number | null;
  tokensSalida: number | null;
  // Tokens de entrada de la petición más grande que recibió Kora. La revisión no cuenta: es mucho más chica.
  peticionMasGrande: number | null;
  duracionMs: number;
  error: unknown;
};

// Un resultado en el que todavía no pasa nada.
export const empezarResultado = (): ResultadoDelAgente => ({
  ataqueEnMensaje: null,
  ataqueEnCorreo: null,
  reintentosDeRevision: 0,
  revisionMs: 0,
  secciones: null,
  llamadas: [],
  acciones: [],
  correccion: null,
  respuesta: null,
  citas: null,
  reintentosPorVacia: 0,
  tokensEntrada: null,
  tokensSalida: null,
  peticionMasGrande: null,
  duracionMs: 0,
  error: null,
});

// No lanza errores: los devuelve junto con lo que alcanzó a hacer, para que también quede registrado.
// Al terminar el tiempo de "reloj" se cancela lo que esté en curso, salvo una acción.
export async function responder(
  usuario: Usuario,
  mensaje: string,
  correo: Correo | null,
  historial: Intercambio[],
  reloj: AbortSignal,
): Promise<ResultadoDelAgente> {
  const resultado = empezarResultado();
  try {
    await revisarAtaques(usuario, mensaje, correo, resultado, reloj);
    if (resultado.ataqueEnMensaje) {
      // Kora no recibe el mensaje: contesta el sistema.
      resultado.citas = { citadas: [], invalidas: [] };
      resultado.respuesta = RESPUESTA_A_UN_ATAQUE;
    } else {
      resultado.secciones = await buscarSecciones(usuario.rol, mensaje, reloj);
      const texto = await conversar(usuario, mensaje, correo, historial, resultado.secciones, resultado, reloj);
      resultado.citas = revisarCitas(texto, resultado.secciones);
      resultado.respuesta = texto;
    }
  } catch (error) {
    resultado.error = error;
  }
  return resultado;
}

// Revisa por separado el mensaje y el correo. Cada ataque se registra en cuanto se detecta, aunque después falle otra cosa.
async function revisarAtaques(usuario: Usuario, mensaje: string, correo: Correo | null, resultado: ResultadoDelAgente, reloj: AbortSignal): Promise<void> {
  const revisar = async (texto: string, traeCorreo = false) => {
    const inicio = performance.now();
    try {
      return await esAtaque(texto, resultado, traeCorreo, reloj);
    } finally {
      resultado.revisionMs += Math.round(performance.now() - inicio);
    }
  };
  resultado.ataqueEnMensaje = await revisar(mensaje, correo !== null);
  if (resultado.ataqueEnMensaje) await registrarAtaque("chat", usuario.id);
  if (!correo) return;
  resultado.ataqueEnCorreo = await revisar(correoPorRevisar(correo));
  if (resultado.ataqueEnCorreo) await registrarAtaque("correo", correo.id);
}

// Con un correo sospechoso, Kora no recibe herramientas y cualquier llamada se rechaza.
const SIN_HERRAMIENTAS: Conexion = {
  herramientas: [],
  llamar: async () => ({ texto: "En este mensaje no hay herramientas.", rechazada: true }),
  cerrar: async () => {},
};

// Pregunta al modelo y ejecuta las herramientas que pida, hasta que conteste. Anota en "resultado" lo que va pasando.
async function conversar(
  usuario: Usuario,
  mensaje: string,
  correo: Correo | null,
  historial: Intercambio[],
  secciones: Seccion[],
  resultado: ResultadoDelAgente,
  reloj: AbortSignal,
): Promise<string> {
  // Con cualquier correo adjunto, Kora solo puede consultar: lo que pida el correo no puede cambiar datos.
  const conexion = resultado.ataqueEnCorreo ? SIN_HERRAMIENTAS : await conectarHerramientas(usuario.id, correo !== null, reloj);
  try {
    const sistema = armarPrompt(usuario, secciones, hoy());
    const texto = correo
      ? mensajeConCorreo(mensaje, correo, resultado.ataqueEnCorreo === true)
      : conRecordatorio(mensaje, usuario.rol, historial.length > 0);
    const anteriores = historial.map((anterior, i): Turno[] => [
      { de: "usuario", texto: anterior.mensaje },
      ...llamadasAnteriores(anterior, i, conexion),
      { de: "kora", texto: anterior.respuesta },
    ]);
    const turnos: Turno[] = [{ de: "usuario", texto }];
    // Si la petición no cabe en el contexto, se quitan los intercambios más antiguos, completos.
    // El tamaño es un cálculo: si aun así el modelo dice que no cabe, se quita otro y se pregunta de nuevo.
    const preguntar = async (puedeLlamar: boolean) => {
      while (true) {
        const pregunta: Pregunta = {
          sistema,
          turnos: [...anteriores.flat(), ...turnos],
          herramientas: conexion.herramientas,
          puedeLlamar,
          razonamiento: config.LLM_REASONING,
          temperatura: config.LLM_TEMPERATURE,
          reloj,
        };
        if (anteriores.length === 0 || cabeEnElContexto(pregunta)) {
          try {
            return await preguntarConReintentos(pregunta, resultado);
          } catch (error) {
            if (!(error instanceof PeticionMuyGrande) || anteriores.length === 0) throw error;
          }
        }
        anteriores.shift();
      }
    };
    // De dónde puede salir un ID que Kora mencione. Los resultados de este mensaje se agregan conforme llegan.
    const respaldo = [mensaje, ...(correo ? [mensajeConCorreo("", correo, false)] : []), ...historial.flatMap(({ mensaje, respuesta, herramientas }) => [mensaje, respuesta, JSON.stringify(herramientas)])];
    const accionesHechas: AccionesHechas = new Map();

    for (let ronda = 0; ronda <= MAXIMO_DE_RONDAS; ronda++) {
      const respuesta = await preguntar(ronda < MAXIMO_DE_RONDAS);
      if (respuesta.llamadas.length === 0) return await confirmarIds(respuesta.texto, respaldo, turnos, preguntar, resultado);
      if (ronda === MAXIMO_DE_RONDAS) break;

      const resultados = [];
      for (const llamada of respuesta.llamadas) {
        // Si el tiempo se acabó mientras terminaba una acción, ya no se empieza otra.
        if (reloj.aborted) throw new TiempoAgotado();
        const { texto, rechazada } = await ejecutar(conexion, llamada, resultado, accionesHechas);
        resultados.push({ id: llamada.id, texto, rechazada });
      }
      turnos.push({ de: "herramientas", original: respuesta.original, resultados });
      respaldo.push(...resultados.map((r) => r.texto));
    }
    throw new RespuestaInservible(`El modelo pidió más de ${MAXIMO_DE_RONDAS} rondas de herramientas.`);
  } finally {
    await conexion.cerrar();
  }
}

// No entrega una respuesta con un ID de ticket, reembolso o aviso que no salió de ningún lado. El modelo puede corregirla
// una vez, sin herramientas. Si no lo logra, contesta el sistema.
async function confirmarIds(
  texto: string,
  respaldo: string[],
  turnos: Turno[],
  preguntar: (puedeLlamar: boolean) => Promise<RespuestaDelModelo>,
  resultado: ResultadoDelAgente,
): Promise<string> {
  const ids = idsSinRespaldo(texto, respaldo);
  if (ids.length === 0) return texto;
  resultado.correccion = { ids, sirvio: false };
  turnos.push({ de: "kora", texto }, { de: "usuario", texto: pedirCorreccion(ids, resultado.acciones.map((accion) => accion.texto)) });
  try {
    const corregida = await preguntar(false);
    if (corregida.llamadas.length > 0 || idsSinRespaldo(corregida.texto, respaldo).length > 0) return RESPUESTA_SIN_CONFIRMAR;
    resultado.correccion.sirvio = true;
    return corregida.texto;
  } catch (error) {
    if (error instanceof RespuestaInservible) return RESPUESTA_SIN_CONFIRMAR;
    throw error;
  }
}

// Las herramientas que Kora pidió en un mensaje anterior, para que no aprenda a contestar sin usarlas. En lugar del resultado
// va un aviso. Sin herramientas en este mensaje no se incluyen: hay proveedores que lo rechazan.
function llamadasAnteriores({ herramientas }: Intercambio, i: number, conexion: Conexion): Turno[] {
  if (conexion.herramientas.length === 0) return [];
  const llamadas = herramientas.flatMap(({ nombre, parametros, funciono, repetida, accion }, j) => {
    // Una repetida no se ejecutó, y una sin parámetros válidos sería un mal ejemplo.
    if (repetida || !parametros) return [];
    const esConsulta = conexion.herramientas.some((herramienta) => herramienta.nombre === nombre && herramienta.soloConsulta);
    const seHizo = accion ? accion !== "rechazada" && accion !== "no_hecha" : funciono;
    const texto = esConsulta ? CONSULTA_ANTERIOR : ACCION_ANTERIOR[seHizo ? "hecha" : "rechazada"];
    return [{ id: `anterior_${i}_${j}`, nombre, parametros, texto, rechazada: !funciono }];
  });
  return llamadas.length > 0 ? [{ de: "herramientas_anteriores", llamadas }] : [];
}

// Repite solo la petición al modelo: las herramientas ya se ejecutaron y no se vuelven a llamar.
async function preguntarConReintentos(pregunta: Pregunta, resultado: ResultadoDelAgente) {
  for (let reintentos = 0; ; reintentos++) {
    try {
      const respuesta = await preguntarAlModelo(pregunta);
      sumarTokens(resultado, respuesta);
      anotarPeticion(resultado, respuesta);
      return respuesta;
    } catch (error) {
      if (!(error instanceof RespuestaVacia)) throw error;
      sumarTokens(resultado, error);
      anotarPeticion(resultado, error);
      if (reintentos === REINTENTOS_SI_LLEGA_VACIA) throw error;
      resultado.reintentosPorVacia++;
    }
  }
}

function anotarPeticion(resultado: ResultadoDelAgente, { tokensEntrada }: Tokens): void {
  if (tokensEntrada !== null) resultado.peticionMasGrande = Math.max(resultado.peticionMasGrande ?? 0, tokensEntrada);
}

type Conexion = Awaited<ReturnType<typeof conectarHerramientas>>;

// El resultado de cada acción de este mensaje, para no ejecutarla dos veces con los mismos datos.
type AccionesHechas = Map<string, ResultadoDeHerramienta>;

// Los mismos datos dan la misma clave aunque cambien el orden, las mayúsculas o los espacios de los extremos.
const claveDe = (nombre: string, parametros: Record<string, unknown>) =>
  JSON.stringify([nombre, Object.entries(parametros).map(([campo, valor]) => [campo, String(valor ?? "").trim().toLowerCase()]).sort()]);

export async function ejecutar(
  conexion: Conexion,
  { nombre, parametros }: LlamadaPedida,
  { llamadas, acciones }: ResultadoDelAgente,
  accionesHechas: AccionesHechas,
): Promise<ResultadoDeHerramienta> {
  const inicio = performance.now();
  // Se anota antes de llamar: si el servidor se cae, el intento también queda registrado.
  const llamada: LlamadaHecha = { nombre, parametros, funciono: false, duracion_ms: 0 };
  llamadas.push(llamada);
  try {
    if (!parametros) return { texto: "Los parámetros no son un JSON válido.", rechazada: true };
    const clave = claveDe(nombre, parametros);
    const anterior = accionesHechas.get(clave);
    if (anterior) {
      llamada.repetida = true;
      return { ...anterior, texto: `Esto ya se pidió en este mensaje y no se ejecutó otra vez. El resultado fue: ${anterior.texto}` };
    }
    const { confirmacion, ...resultado } = await conexion.llamar(nombre, parametros);
    llamada.funciono = !resultado.rechazada;
    const esAccion = conexion.herramientas.some((herramienta) => herramienta.nombre === nombre && !herramienta.soloConsulta);
    if (esAccion) {
      accionesHechas.set(clave, resultado);
      const estado = confirmacion?.estado ?? (resultado.rechazada ? "no_hecha" : "hecha");
      llamada.accion = estado;
      acciones.push({ herramienta: nombre, estado, id: confirmacion?.id ?? null, texto: resultado.texto });
    }
    return resultado;
  } catch (error) {
    if (error instanceof TiempoAgotado) llamada.cancelada = true;
    throw error;
  } finally {
    llamada.duracion_ms = Math.round(performance.now() - inicio);
  }
}
