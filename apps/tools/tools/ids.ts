// Revisa que cada ID sea del tipo que pide su parámetro. Sin esto, un cliente mandado como envío parecía no tener registros.
import type { User } from "@kora/database/users";
import { db } from "@kora/database/connection";
import type { Action } from "@kora/permissions";
import { notAvailable, Rejection, type Tool } from "./tool.ts";

type IdType = { label: string; example: string; format: RegExp; parameters: string[] };
const TYPES: IdType[] = [
  { label: "un envío", example: "ENV-0000", format: /^ENV-\d+$/, parameters: ["shipment_id"] },
  { label: "un cliente", example: "CLI-000", format: /^CLI-\d+$/, parameters: ["customer_id", "customer"] },
  { label: "un ticket", example: "TIC-000", format: /^TIC-\d+$/, parameters: ["ticket_id"] },
  { label: "una solicitud de reembolso", example: "REE-000", format: /^REE-\d+$/, parameters: ["refund_id"] },
  { label: "una ruta", example: "RUT-00", format: /^RUT-\d+$/, parameters: ["route_id"] },
  { label: "un empleado", example: "EMP-000", format: /^EMP-\d+$/, parameters: ["employee"] },
  { label: "un usuario", example: "USR-000", format: /^USR-\d+$/, parameters: [] },
];
// Aceptan también un nombre: ahí solo es un error el ID de otro tipo.
const ACCEPTS_NAME = ["customer", "employee"];
// "reference" acepta el ID de varios tipos.
const REFERENCE_PARAMETERS = ["shipment_id", "ticket_id", "refund_id", "customer_id"];

const typesFor = (parameter: string) =>
  TYPES.filter(({ parameters }) => (parameter === "reference" ? REFERENCE_PARAMETERS.some((id) => parameters.includes(id)) : parameters.includes(parameter)));

export function checkIds(tool: Tool, parameters: Record<string, unknown>): void {
  for (const [parameter, value] of Object.entries(parameters)) {
    const expected = typesFor(parameter);
    if (expected.length === 0 || typeof value !== "string") continue;
    const id = value.trim().toUpperCase();
    if (expected.some(({ format }) => format.test(id))) continue;
    const actualType = TYPES.find(({ format }) => format.test(id));
    if (!actualType && ACCEPTS_NAME.includes(parameter)) continue;

    const expectation = `En ${parameter} va el ID de ${expected.map(({ label, example }) => `${label}, como ${example}`).join(", o de ")}${ACCEPTS_NAME.includes(parameter) ? ", o su nombre" : ""}.`;
    if (!actualType) throw new Rejection(`Parámetro equivocado, no se buscó nada: "${value}" no tiene el formato de un ID. ${expectation}`);
    const correct = actualType.parameters.find((name) => name in tool.parameters.shape);
    const advice = correct
      ? `Llama otra vez a ${tool.name} con ${correct}="${id}".`
      : actualType.parameters[0]
        ? `Ese ID va en el parámetro ${actualType.parameters[0]}, que ${tool.name} no tiene. ${expectation}`
        : `Ninguna herramienta busca por ese ID. ${expectation}`;
    throw new Rejection(`Parámetro equivocado, no se buscó nada: ${id} es el ID de ${actualType.label}, no de ${expected.map(({ label }) => label).join(" ni de ")}. ${advice}`);
  }
}

// Para distinguir a un cliente sin registros de uno que no existe. Quien solo ve lo suyo recibe lo mismo si es ajeno o no existe.
export async function requireCustomer(user: User, action: Action, seesAll: boolean, customerId: string): Promise<void> {
  const { rowCount } = await db.query("SELECT FROM customers WHERE id = $1 AND ($2::boolean OR id = $3)", [customerId, seesAll, user.customer_id]);
  if (!rowCount) throw notAvailable(user, action, `al cliente ${customerId}`);
}
