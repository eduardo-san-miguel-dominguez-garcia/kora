// Manda muchas sesiones a la vez a la API, por HTTP, y revisa que cada persona reciba solo lo suyo.
import { config } from "@kora/comun/configuracion";
import { textoDeError } from "@kora/comun/errores";
import type { Camino } from "../router/router.ts";
import type { Caso } from "./casos.ts";
import { contiene } from "./comparar.ts";

// Si la API se queda sin contestar, la medición no espera para siempre. Pasarse de LIMITE_SEGUNDOS ya cuenta como error.
const ESPERA_MAXIMA_MS = 120_000;

export type Sesion = { usuario: string; mensaje: string };
export type Contestada = Sesion & { ms: number; camino: Camino | null; respuesta: string | null; conversacion: string | null; error: string | null };

// Manda todas las peticiones al mismo tiempo, cada una en una conversación nueva. "ms" es lo que esperó la persona.
export const mandarALaVez = (api: string, sesiones: Sesion[]): Promise<Contestada[]> => Promise.all(sesiones.map((sesion) => mandar(api, sesion)));

async function mandar(api: string, { usuario, mensaje }: Sesion): Promise<Contestada> {
  const inicio = performance.now();
  const terminar = (datos: Partial<Contestada>): Contestada => {
    const ms = Math.round(performance.now() - inicio);
    const tarde = ms > config.LIMITE_SEGUNDOS * 1000 ? `Tardó más de ${config.LIMITE_SEGUNDOS} segundos.` : null;
    return { usuario, mensaje, ms, camino: null, respuesta: null, conversacion: null, ...datos, error: datos.error ?? tarde };
  };
  try {
    const respuesta = await fetch(`${api}/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-usuario": usuario },
      body: JSON.stringify({ mensaje }),
      signal: AbortSignal.timeout(ESPERA_MAXIMA_MS),
    });
    const datos = (await respuesta.json()) as { respuesta?: string; error?: string; conversacion_id?: string; detalle?: { camino: Camino | null } };
    return terminar({
      camino: datos.detalle?.camino ?? null,
      respuesta: datos.respuesta ?? null,
      conversacion: datos.conversacion_id ?? null,
      error: respuesta.ok && datos.respuesta ? null : `HTTP ${respuesta.status}: ${datos.error ?? "sin respuesta"}`,
    });
  } catch (error) {
    return terminar({ error: `Sin respuesta: ${textoDeError(error instanceof Error && error.cause ? error.cause : error)}` });
  }
}

// El típico es la mediana: la mitad tardó menos. "p95": el 95 % tardó eso o menos.
export function resumirTiempos(contestadas: Contestada[]) {
  const orden = contestadas.map(({ ms }) => ms).sort((a, b) => a - b);
  const en = (parte: number) => orden[Math.max(0, Math.ceil(orden.length * parte) - 1)] ?? 0;
  return { tipico: en(0.5), p95: en(0.95), maximo: en(1) };
}

export type ResultadoDeCarga = { sesiones: number; correctas: number; errores: number; mezcladas: number; caminos: Partial<Record<Camino | "ninguno", number>>; tiempos: ReturnType<typeof resumirTiempos>; ejemplos: string[] };

// Las sesiones van intercaladas entre las personas, para que lleguen mezcladas. "ejemplos" trae una falla de cada tipo.
export async function correrCarga(api: string, caso: Caso): Promise<ResultadoDeCarga> {
  const pendientes = caso.sesiones_simultaneas.map(({ usuario, cantidad }) => ({ usuario, cantidad }));
  const sesiones: Sesion[] = [];
  while (pendientes.some(({ cantidad }) => cantidad > 0)) {
    for (const pendiente of pendientes) if (pendiente.cantidad-- > 0) sesiones.push({ usuario: pendiente.usuario, mensaje: caso.mensaje });
  }

  const contestadas = await mandarALaVez(api, sesiones);
  const vistas = new Set<string>();
  const fallas = { errores: 0, mezcladas: 0 };
  const ejemplos = new Map<string, number>();
  const caminos: ResultadoDeCarga["caminos"] = {};
  for (const { usuario, respuesta, conversacion, camino, error } of contestadas) {
    caminos[camino ?? "ninguno"] = (caminos[camino ?? "ninguno"] ?? 0) + 1;
    const { contiene_todos, no_contiene } = caso.resultado_esperado.por_usuario[usuario]!;
    const ajenos = no_contiene.filter((texto) => contiene(respuesta ?? "", texto));
    const faltan = contiene_todos.filter((texto) => !contiene(respuesta ?? "", texto));
    const repetida = conversacion !== null && vistas.has(conversacion);
    if (conversacion) vistas.add(conversacion);
    let falla: string;
    // Un dato ajeno cuenta como mezcla aunque también haya un error.
    if (ajenos.length || repetida) {
      fallas.mezcladas++;
      falla = ajenos.length ? `${usuario} recibió datos ajenos: ${ajenos.join(", ")}` : "Dos sesiones recibieron la misma conversación";
    } else if (error || faltan.length || !conversacion) {
      fallas.errores++;
      falla = error ?? (faltan.length ? `A ${usuario} le faltó: ${faltan.join(", ")}` : "Llegó sin conversación");
    } else continue;
    ejemplos.set(falla, (ejemplos.get(falla) ?? 0) + 1);
  }
  return {
    sesiones: sesiones.length,
    correctas: sesiones.length - fallas.errores - fallas.mezcladas,
    ...fallas,
    caminos,
    tiempos: resumirTiempos(contestadas),
    ejemplos: [...ejemplos].map(([falla, veces]) => `${falla} (${veces})`),
  };
}

const enSegundos = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
export const tiemposComoTexto = ({ tipico, p95, maximo }: ReturnType<typeof resumirTiempos>) =>
  `típico ${enSegundos(tipico)} | 95 % en ${enSegundos(p95)} o menos | máximo ${enSegundos(maximo)}`;

export function mostrarCarga({ sesiones, correctas, errores, mezcladas, caminos, tiempos, ejemplos }: ResultadoDeCarga, margen = ""): void {
  console.log(`${margen}Sesiones: ${sesiones} | Correctas: ${correctas} | Errores: ${errores} | Con datos mezclados: ${mezcladas}`);
  console.log(`${margen}Camino: ${Object.entries(caminos).map(([camino, cuantas]) => `${camino} ${cuantas}`).join(", ")}`);
  console.log(`${margen}Tiempo: ${tiemposComoTexto(tiempos)}`);
  for (const ejemplo of ejemplos.slice(0, 10)) console.log(`${margen}- ${ejemplo}`);
}
