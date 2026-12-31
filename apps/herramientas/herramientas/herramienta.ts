// Lo que tienen en común todas las herramientas.
import type { z } from "zod";
import type { Usuario } from "@kora/base-de-datos/usuarios";
import { PERMISOS, type Accion } from "@kora/permisos";
import type { Lista } from "../formato.ts";

// Lo que devuelve una acción. Además del texto, dice qué pasó y el ID del registro que creó o cambió, para confirmarlo sin depender de Kora.
// Los tres primeros estados dicen cómo quedó un reembolso; "rechazada" es una solicitud que el sistema guardó como rechazada.
// Si la acción no se hizo, sale un Rechazo y el estado que recibe el agente es "no_hecha".
export type ResultadoDeAccion = { texto: string; estado: "aprobada" | "pendiente" | "rechazada" | "hecha"; id: string };

export type Herramienta<P extends z.ZodObject = z.ZodObject> = {
  nombre: string;
  // Una "accion" cambia datos. Con un correo adjunto, Kora solo recibe las de "consulta".
  tipo: "consulta" | "accion";
  // El permiso de packages/permisos que se necesita para verla y usarla.
  permiso: Accion;
  descripcion: string;
  parametros: P;
  usar(usuario: Usuario, parametros: z.infer<P>): Promise<string | Lista | ResultadoDeAccion>;
};

// Solo ayuda a TypeScript a deducir el tipo de los parámetros.
export const definir = <P extends z.ZodObject>(herramienta: Herramienta<P>) => herramienta;

// La llamada se rechaza sin cambiar nada y Kora recibe este mensaje. "id" es el registro que no se cambió, si la persona puede verlo.
export class Rechazo extends Error {
  id: string | null;
  constructor(mensaje: string, id: string | null = null) {
    super(mensaje);
    this.id = id;
  }
}

export const tienePermiso = (usuario: Usuario, accion: Accion) => PERMISOS[usuario.rol].acciones[accion] !== undefined;

export const veTodos = (usuario: Usuario, accion: Accion) => PERMISOS[usuario.rol].acciones[accion] === "todos";

// Quien solo ve lo suyo recibe el mismo mensaje si el registro es ajeno o si no existe.
export const noDisponible = (usuario: Usuario, accion: Accion, registro: string) =>
  new Rechazo(
    veTodos(usuario, accion) ? `No se encontró ${registro}.` : `No puedes ver ${registro} o no existe.`,
  );
