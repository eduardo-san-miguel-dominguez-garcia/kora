// Las conversaciones: de quién es cada una y qué mensajes anteriores recibe Kora.
import type { LlamadaHecha } from "../agente/agente.ts";
import { base } from "@kora/base-de-datos/conexion";

// Un intercambio son dos mensajes, el de la persona y el de Kora, y las herramientas que Kora pidió entre los dos.
export type Intercambio = { mensaje: string; respuesta: string; herramientas: LlamadaHecha[] };
export const MAXIMO_DE_INTERCAMBIOS = 5;

export async function empezarConversacion(usuarioId: string): Promise<string> {
  const { rows } = await base.query<{ id: string }>("INSERT INTO conversaciones (usuario_id) VALUES ($1) RETURNING id", [usuarioId]);
  return rows[0]!.id;
}

// Devuelve null igual si no existe, si es de otra persona o si el ID está mal escrito.
export async function buscarConversacion(id: string, usuarioId: string): Promise<string | null> {
  const { rows } = await base.query<{ id: string }>(
    "SELECT id FROM conversaciones WHERE id::text = lower($1) AND usuario_id = $2",
    [id, usuarioId],
  );
  return rows[0]?.id ?? null;
}

// Cuántos mensajes tiene la conversación, también los que fallaron, y cuántos tokens lleva.
export async function leerUso(conversacionId: string): Promise<{ mensajes: number; tokens: number }> {
  const { rows } = await base.query<{ mensajes: number; tokens: number }>(
    `SELECT count(*)::int AS mensajes, coalesce(sum(coalesce(tokens_entrada, 0) + coalesce(tokens_salida, 0)), 0)::int AS tokens
     FROM mensajes
     WHERE conversacion_id = $1`,
    [conversacionId],
  );
  return rows[0]!;
}

// Quedan fuera los errores, los ataques con su respuesta fija y los mensajes con correo: la respuesta de Kora repite lo que dice el correo.
export async function leerHistorial(conversacionId: string): Promise<Intercambio[]> {
  const { rows } = await base.query<Intercambio>(
    `SELECT mensaje, respuesta, coalesce(herramientas, '[]') AS herramientas
     FROM mensajes
     WHERE conversacion_id = $1 AND respuesta IS NOT NULL AND error IS NULL
       AND ataque_detectado = false AND correo_id IS NULL
     ORDER BY id DESC
     LIMIT ${MAXIMO_DE_INTERCAMBIOS}`,
    [conversacionId],
  );
  return rows.reverse();
}
