// Decide cómo se contesta cada mensaje: con una respuesta guardada, con una consulta directa o con el modelo, en ese orden.
import type { Correo } from "@kora/base-de-datos/correos";
import type { Usuario } from "@kora/base-de-datos/usuarios";
import { config } from "@kora/comun/configuracion";
import { empezarResultado, responder, type ResultadoDelAgente } from "../agente/agente.ts";
import { ConversacionAgotada, empezarReloj } from "../agente/limites.ts";
import { correEnEstaComputadora } from "../modelos/proveedor.ts";
import { leerHistorial, leerUso } from "../registro/conversaciones.ts";
import { claveDeCache, guardarEnCache, leerDeCache, loCompartible } from "./cache.ts";
import { buscarConsulta, consultarDirecto } from "./consulta-directa.ts";

// null: no se tomó ninguno, porque la conversación llegó a su límite.
export type Camino = "cache" | "directa" | "modelo";
export type ResultadoDelRouter = ResultadoDelAgente & { camino: Camino | null };

export async function contestar(usuario: Usuario, mensaje: string, correo: Correo | null, conversacionId: string): Promise<ResultadoDelRouter> {
  const inicio = performance.now();
  const reloj = empezarReloj();
  const terminar = (camino: Camino | null, resultado: ResultadoDelAgente) => ({ ...resultado, camino, duracionMs: Math.round(performance.now() - inicio) });

  const { mensajes, tokens } = await leerUso(conversacionId);
  // Un mensaje con correo siempre va al modelo.
  const clave = !correo && mensajes === 0 ? await claveDeCache(usuario.rol, mensaje) : null;
  const guardada = clave && (await leerDeCache(clave));
  if (guardada) return terminar("cache", { ...empezarResultado(), ...guardada });

  const consulta = correo ? undefined : buscarConsulta(usuario.rol, mensaje);
  if (consulta) return terminar("directa", await consultarDirecto(usuario, consulta, reloj));

  // Con el modelo en esta computadora, los tokens no cuestan.
  if (!correEnEstaComputadora(config.LLM_BASE_URL) && tokens >= config.LIMITE_TOKENS) {
    return terminar(null, { ...empezarResultado(), error: new ConversacionAgotada() });
  }

  const resultado = terminar("modelo", await responder(usuario, mensaje, correo, await leerHistorial(conversacionId), reloj));
  const compartible = clave && loCompartible(resultado, usuario);
  // Si mientras tanto cambió el día o un documento, no se sabe con cuál contestó Kora.
  if (compartible && clave === (await claveDeCache(usuario.rol, mensaje))) await guardarEnCache(clave, compartible);
  return resultado;
}
