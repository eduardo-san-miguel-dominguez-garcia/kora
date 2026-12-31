// Lo que la web le pide a la API de Kora y la forma de cada respuesta.
import type { Rol } from "@kora/permisos";

export type Usuario = { id: string; nombre: string; rol: Rol };
export type Permisos = Record<Rol, { permitido: string[]; denegado: string[]; acciones: string[] }>;
export type Correo = { id: string; remitente: string; fecha: string; asunto: string; cuerpo: string };

// Los tres primeros estados dicen cómo quedó un reembolso. "no_hecha": el sistema no permitió la acción y nada cambió.
export type Accion = { herramienta: string; estado: "aprobada" | "pendiente" | "rechazada" | "hecha" | "no_hecha"; id: string | null; texto: string };
export type Fuente = { documento: string; titulo: string; version: string; seccion: number; seccion_titulo: string };
export type Llamada = {
  herramienta: string;
  parametros: Record<string, unknown> | null;
  resultado: "funciono" | "rechazada" | "repetida" | "cancelada" | "sin_respuesta";
  duracion_ms: number;
};
export type Detalle = {
  // Cómo se contestó. null: la conversación llegó a su límite y no se contestó.
  camino: "cache" | "directa" | "modelo" | null;
  duracion_ms: number;
  revision: { duracion_ms: number; mensaje: boolean | null; correo: boolean | null };
  documentos: { documento: string; titulo: string; version: string; secciones: { seccion: number; titulo: string; origen: "encontrada" | "agregada" }[] }[] | null;
  llamadas: Llamada[];
  reintentos: { revision: number; respuesta_vacia: number; correccion_de_ids: number };
  tokens: { entrada: number | null; salida: number | null };
};

type Comun = { acciones: Accion[]; conversacion_id: string; modelo: string | null; prompt_version: string | null; detalle: Detalle };
export type Respuesta = Comun & { respuesta: string; fuentes: Fuente[] };

// Cualquier respuesta que no es 200. Un 502, un 504 (se acabó el tiempo) y un 409 (la conversación llegó a su límite) traen también lo de "Comun"; los demás errores, solo el texto.
// "sin_conexion" y "llego" los pone el proxy cuando Kora no contesta.
export type Falla = { error: string; sin_conexion?: boolean; llego?: boolean } & Partial<Comun>;
export class ErrorDeKora extends Error {
  falla: Falla;
  constructor(falla: Falla) {
    super(falla.error);
    this.falla = falla;
  }
}

async function pedir<T>(ruta: string, usuarioId?: string, cuerpo?: object): Promise<T> {
  let respuesta: Response;
  try {
    respuesta = await fetch(`/api${ruta}`, {
      method: cuerpo ? "POST" : "GET",
      headers: { ...(cuerpo && { "Content-Type": "application/json" }), ...(usuarioId && { "x-usuario": usuarioId }) },
      body: cuerpo && JSON.stringify(cuerpo),
    });
  } catch {
    throw new ErrorDeKora({ error: "Se perdió la conexión con la página.", sin_conexion: true, llego: true });
  }
  const datos = await respuesta.json().catch(() => null);
  if (!respuesta.ok || !datos) throw new ErrorDeKora(datos?.error ? datos : { error: "Kora contestó algo que no se entiende." });
  return datos;
}

export const pedirUsuarios = () => pedir<Usuario[]>("/usuarios");
export const pedirPermisos = () => pedir<Permisos>("/permisos");
export const pedirCorreos = (usuarioId: string) => pedir<Correo[]>("/correos", usuarioId);
export const mandarMensaje = (usuarioId: string, mensaje: string, correoId?: string, conversacionId?: string) =>
  pedir<Respuesta>("/chat", usuarioId, { mensaje, correo_id: correoId, conversacion_id: conversacionId });
