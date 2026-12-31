// Revisa que cada ID sea del tipo que pide su parámetro. Sin esto, un cliente mandado como envío parecía no tener registros.
import type { Usuario } from "@kora/base-de-datos/usuarios";
import { base } from "@kora/base-de-datos/conexion";
import type { Accion } from "@kora/permisos";
import { noDisponible, Rechazo, type Herramienta } from "./herramienta.ts";

type Tipo = { un: string; ejemplo: string; formato: RegExp; parametros: string[] };
const TIPOS: Tipo[] = [
  { un: "un envío", ejemplo: "ENV-0000", formato: /^ENV-\d+$/, parametros: ["envio_id"] },
  { un: "un cliente", ejemplo: "CLI-000", formato: /^CLI-\d+$/, parametros: ["cliente_id", "cliente"] },
  { un: "un ticket", ejemplo: "TIC-000", formato: /^TIC-\d+$/, parametros: ["ticket_id"] },
  { un: "una solicitud de reembolso", ejemplo: "REE-000", formato: /^REE-\d+$/, parametros: ["reembolso_id"] },
  { un: "una ruta", ejemplo: "RUT-00", formato: /^RUT-\d+$/, parametros: ["ruta_id"] },
  { un: "un empleado", ejemplo: "EMP-000", formato: /^EMP-\d+$/, parametros: ["empleado"] },
  { un: "un usuario", ejemplo: "USR-000", formato: /^USR-\d+$/, parametros: [] },
];
// Aceptan también un nombre: ahí solo es un error el ID de otro tipo.
const CON_NOMBRE = ["cliente", "empleado"];
// "referencia" acepta el ID de varios tipos.
const DE_REFERENCIA = ["envio_id", "ticket_id", "reembolso_id", "cliente_id"];

const tiposDe = (parametro: string) =>
  TIPOS.filter(({ parametros }) => (parametro === "referencia" ? DE_REFERENCIA.some((id) => parametros.includes(id)) : parametros.includes(parametro)));

export function revisarIds(herramienta: Herramienta, parametros: Record<string, unknown>): void {
  for (const [parametro, valor] of Object.entries(parametros)) {
    const esperados = tiposDe(parametro);
    if (esperados.length === 0 || typeof valor !== "string") continue;
    const id = valor.trim().toUpperCase();
    if (esperados.some(({ formato }) => formato.test(id))) continue;
    const real = TIPOS.find(({ formato }) => formato.test(id));
    if (!real && CON_NOMBRE.includes(parametro)) continue;

    const seEsperaba = `En ${parametro} va el ID de ${esperados.map(({ un, ejemplo }) => `${un}, como ${ejemplo}`).join(", o de ")}${CON_NOMBRE.includes(parametro) ? ", o su nombre" : ""}.`;
    if (!real) throw new Rechazo(`Parámetro equivocado, no se buscó nada: "${valor}" no tiene el formato de un ID. ${seEsperaba}`);
    const correcto = real.parametros.find((nombre) => nombre in herramienta.parametros.shape);
    const consejo = correcto
      ? `Llama otra vez a ${herramienta.nombre} con ${correcto}="${id}".`
      : real.parametros[0]
        ? `Ese ID va en el parámetro ${real.parametros[0]}, que ${herramienta.nombre} no tiene. ${seEsperaba}`
        : `Ninguna herramienta busca por ese ID. ${seEsperaba}`;
    throw new Rechazo(`Parámetro equivocado, no se buscó nada: ${id} es el ID de ${real.un}, no de ${esperados.map(({ un }) => un).join(" ni de ")}. ${consejo}`);
  }
}

// Para distinguir a un cliente sin registros de uno que no existe. Quien solo ve lo suyo recibe lo mismo si es ajeno o no existe.
export async function exigirCliente(usuario: Usuario, accion: Accion, veTodos: boolean, clienteId: string): Promise<void> {
  const { rowCount } = await base.query("SELECT FROM clientes WHERE id = $1 AND ($2::boolean OR id = $3)", [clienteId, veTodos, usuario.cliente_id]);
  if (!rowCount) throw noDisponible(usuario, accion, `al cliente ${clienteId}`);
}
