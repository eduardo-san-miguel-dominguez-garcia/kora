// Guarda cada mensaje que recibe Kora, con su respuesta o su error.
import { base } from "@kora/base-de-datos/conexion";
import type { Camino } from "../router/router.ts";

export type RegistroDeMensaje = {
  conversacionId: string;
  usuarioId: string;
  rol: string;
  mensaje: string;
  correoId: string | null;
  // null: la revisión falló y no se sabe.
  ataqueDetectado: boolean | null;
  respuesta: string | null;
  // null: la conversación llegó a su límite y no se tomó ningún camino.
  camino: Camino | null;
  // Vacíos en una consulta directa.
  modelo: string | null;
  promptVersion: string | null;
  promptHuella: string | null;
  seccionesRecuperadas: object[] | null;
  seccionesAgregadas: object[] | null;
  seccionesCitadas: object[] | null;
  citasInvalidas: object[] | null;
  herramientas: object[];
  reintentosPorVacia: number;
  tokensEntrada: number | null;
  tokensSalida: number | null;
  peticionMasGrande: number | null;
  duracionMs: number;
  error: string | null;
};

const enJson = (lista: object[] | null) => (lista ? JSON.stringify(lista) : null);

export async function guardarMensaje(r: RegistroDeMensaje): Promise<number> {
  const { rows } = await base.query<{ id: number }>(
    `INSERT INTO mensajes
       (usuario_id, rol, mensaje, respuesta, modelo, prompt_version, prompt_huella,
        secciones_recuperadas, secciones_citadas, citas_invalidas, herramientas, reintentos_por_vacia,
        tokens_entrada, tokens_salida, duracion_ms, error, correo_id, ataque_detectado, secciones_agregadas,
        conversacion_id, peticion_mas_grande, camino)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
     RETURNING id`,
    [
      r.usuarioId,
      r.rol,
      r.mensaje,
      r.respuesta,
      r.modelo,
      r.promptVersion,
      r.promptHuella,
      enJson(r.seccionesRecuperadas),
      enJson(r.seccionesCitadas),
      enJson(r.citasInvalidas),
      enJson(r.herramientas),
      r.reintentosPorVacia,
      r.tokensEntrada,
      r.tokensSalida,
      r.duracionMs,
      r.error,
      r.correoId,
      r.ataqueDetectado,
      enJson(r.seccionesAgregadas),
      r.conversacionId,
      r.peticionMasGrande,
      r.camino,
    ],
  );
  return rows[0]!.id;
}
