// Lo común a cualquier proveedor de modelos: enviar la petición y revisar quién respondió.
import type { z } from "zod";
import { textoDeError } from "@kora/comun/errores";
import { TiempoAgotado } from "../agente/limites.ts";

const TIEMPO_MAXIMO_MS = 180_000;

// La petición no cabe en el contexto del modelo. Así lo dicen LM Studio, OpenAI y Anthropic.
export class PeticionMuyGrande extends Error {}
const NO_CABE = /exceed_context_size|exceeds the available context|context_length_exceeded|maximum context length|prompt is too long/i;

export const correEnEstaComputadora = (url: string) => ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);

// "reloj" es el límite de tiempo del mensaje. Al cumplirse, la petición se cancela.
export async function enviar<T>(
  baseUrl: string,
  ruta: string,
  headers: Record<string, string>,
  esquema: z.ZodType<T>,
  cuerpo: object,
  reloj?: AbortSignal,
): Promise<T> {
  const propio = AbortSignal.timeout(TIEMPO_MAXIMO_MS);
  const url = baseUrl.replace(/\/+$/, "") + ruta;
  let respuesta: Response;
  let texto: string;
  try {
    respuesta = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(cuerpo),
      signal: reloj ? AbortSignal.any([reloj, propio]) : propio,
    });
    texto = await respuesta.text();
  } catch (error) {
    if (reloj?.aborted) throw new TiempoAgotado();
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new Error(`El modelo no respondió en ${TIEMPO_MAXIMO_MS / 1000} segundos.`);
    }
    const causa = error instanceof Error && error.cause ? error.cause : error;
    throw new Error(`No se pudo conectar con el modelo en ${url} (${textoDeError(causa)}).`);
  }
  if (!respuesta.ok) {
    const mensaje = `El proveedor del modelo respondió HTTP ${respuesta.status}: ${texto.slice(0, 500)}`;
    throw NO_CABE.test(texto) ? new PeticionMuyGrande(mensaje) : new Error(mensaje);
  }
  try {
    return esquema.parse(JSON.parse(texto));
  } catch {
    throw new Error(`El proveedor del modelo respondió con un formato inesperado: ${texto.slice(0, 500)}`);
  }
}

// LM Studio puede contestar con otro modelo cargado si no encuentra el que se le pidió.
export function exigirModelo(pedido: string, respondio: string): void {
  // Los proveedores de paga pueden agregar la fecha: "modelo" responde como "modelo-2026-01-31".
  const conFecha = respondio.startsWith(`${pedido}-`) && /^[\d-]+$/.test(respondio.slice(pedido.length));
  if (respondio !== pedido && !conFecha) {
    throw new Error(`Se pidió el modelo "${pedido}", pero respondió "${respondio}". No se usa esa respuesta.`);
  }
}
