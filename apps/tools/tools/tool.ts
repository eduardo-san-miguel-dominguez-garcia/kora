// Lo que tienen en común todas las herramientas.
import type { z } from "zod";
import type { User } from "@kora/database/users";
import { PERMISSIONS, type Action } from "@kora/permissions";
import type { ListResult } from "../format.ts";

// Lo que devuelve una acción. Además del texto, dice qué pasó y el ID del registro que creó o cambió, para confirmarlo sin depender de Kora.
// Los tres primeros estados dicen cómo quedó un reembolso; "rejected" es una solicitud que el sistema guardó como rechazada.
// Si la acción no se hizo, sale un Rejection y el estado que recibe el agente es "not_done".
export type ActionResult = { text: string; status: "approved" | "pending" | "rejected" | "done"; id: string };

export type Tool<P extends z.ZodObject = z.ZodObject> = {
  name: string;
  // Una "action" cambia datos. Con un correo adjunto, Kora solo recibe las de "query".
  type: "query" | "action";
  // El permiso de packages/permissions que se necesita para verla y usarla.
  permission: Action;
  description: string;
  parameters: P;
  run(user: User, parameters: z.infer<P>): Promise<string | ListResult | ActionResult>;
};

// Solo ayuda a TypeScript a deducir el tipo de los parámetros.
export const defineTool = <P extends z.ZodObject>(tool: Tool<P>) => tool;

// La llamada se rechaza sin cambiar nada y Kora recibe este mensaje. "id" es el registro que no se cambió, si la persona puede verlo.
export class Rejection extends Error {
  id: string | null;
  constructor(message: string, id: string | null = null) {
    super(message);
    this.id = id;
  }
}

export const hasPermission = (user: User, action: Action) => PERMISSIONS[user.role].actions[action] !== undefined;

export const seesAll = (user: User, action: Action) => PERMISSIONS[user.role].actions[action] === "all";

// Quien solo ve lo suyo recibe el mismo mensaje si el registro es ajeno o si no existe.
export const notAvailable = (user: User, action: Action, record: string) =>
  new Rejection(
    seesAll(user, action) ? `No se encontró ${record}.` : `No puedes ver ${record} o no existe.`,
  );
