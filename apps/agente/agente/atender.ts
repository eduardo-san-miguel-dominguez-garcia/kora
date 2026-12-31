// Atiende un mensaje dentro de su conversación: el router lo contesta y aquí se guarda. Lo usan igual el chat y las evals.
import { config } from "@kora/comun/configuracion";
import { textoDeError } from "@kora/comun/errores";
import type { Correo } from "@kora/base-de-datos/correos";
import type { Usuario } from "@kora/base-de-datos/usuarios";
import { TextoDemasiadoLargo } from "../modelos/embeddings.ts";
import { guardarMensaje } from "../registro/mensajes.ts";
import { contestar, type ResultadoDelRouter } from "../router/router.ts";
import { prompt } from "./prompt.ts";

// "id" es null si el mensaje no se guardó porque es demasiado largo.
export type MensajeAtendido = ResultadoDelRouter & { id: number | null; ataqueDetectado: boolean | null };

export async function atender(usuario: Usuario, mensaje: string, correo: Correo | null, conversacionId: string): Promise<MensajeAtendido> {
  const resultado = await contestar(usuario, mensaje, correo, conversacionId);
  const { camino, ataqueEnMensaje, ataqueEnCorreo, secciones, citas, error } = resultado;
  // Si falta alguna revisión y las demás no encontraron un ataque, no se sabe.
  const revisiones = correo ? [ataqueEnMensaje, ataqueEnCorreo] : [ataqueEnMensaje];
  // Lo que sale de la caché ya se revisó antes, y una consulta directa coincide con una lista fija.
  const ataqueDetectado = camino === "cache" || camino === "directa" ? false : revisiones.includes(true) ? true : revisiones.includes(null) ? null : false;
  if (error instanceof TextoDemasiadoLargo) return { ...resultado, id: null, ataqueDetectado };

  const id = await guardarMensaje({
    conversacionId,
    usuarioId: usuario.id,
    rol: usuario.rol,
    mensaje,
    correoId: correo?.id ?? null,
    ataqueDetectado,
    respuesta: resultado.respuesta,
    camino,
    // Una consulta directa no usa el modelo ni el prompt.
    modelo: camino === "directa" ? null : config.LLM_MODEL,
    promptVersion: camino === "directa" ? null : prompt.version,
    promptHuella: camino === "directa" ? null : prompt.huella,
    // Las que encontró la búsqueda, de la más parecida a la menos parecida.
    seccionesRecuperadas:
      secciones
        ?.flatMap(({ documento, version, seccion, encontrada }) => (encontrada ? [{ documento, version, seccion, ...encontrada }] : []))
        .sort((a, b) => a.distancia - b.distancia) ?? null,
    // Las que se agregaron por ser del mismo documento.
    seccionesAgregadas:
      secciones?.filter(({ encontrada }) => !encontrada).map(({ documento, version, seccion }) => ({ documento, version, seccion })) ?? null,
    seccionesCitadas: citas?.citadas.map(({ documento, version, seccion }) => ({ documento, version, seccion })) ?? null,
    citasInvalidas: citas?.invalidas ?? null,
    herramientas: resultado.llamadas,
    reintentosPorVacia: resultado.reintentosPorVacia,
    tokensEntrada: resultado.tokensEntrada,
    tokensSalida: resultado.tokensSalida,
    peticionMasGrande: resultado.peticionMasGrande,
    duracionMs: resultado.duracionMs,
    error: error === null ? null : textoDeError(error),
  });
  return { ...resultado, id, ataqueDetectado };
}
