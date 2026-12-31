import { z } from "zod";
import { base } from "@kora/base-de-datos/conexion";
import { CONTAR, lista, MAXIMO } from "../formato.ts";
import { ocultarCorreo, ocultarDireccion, ocultarTelefono } from "../ocultar.ts";
import { ES_LA_PERSONA } from "./buscar-persona.ts";
import { definir, noDisponible, veTodos } from "./herramienta.ts";

type Cliente = { id: string; nombre: string; correo: string; telefono: string; direccion: string; total: number };

// $2: ve a todos los clientes. $3: el cliente de quien pregunta.
const CONSULTA = `
  SELECT id, nombre, correo, telefono, direccion, ${CONTAR}
  FROM clientes
  WHERE ${ES_LA_PERSONA}
    AND ($2::boolean OR id = $3)
  ORDER BY nombre
  LIMIT ${MAXIMO}`;

export const consultarCliente = definir({
  nombre: "consultar_cliente",
  tipo: "consulta",
  permiso: "clientes",
  descripcion: "Consulta los datos de contacto de un cliente, parcialmente ocultos.",
  parametros: z.object({
    cliente: z.string().trim().min(1).describe("ID del cliente, por ejemplo CLI-000, o su nombre."),
  }),
  async usar(usuario, { cliente }) {
    const { rows } = await base.query<Cliente>(CONSULTA, [cliente, veTodos(usuario, "clientes"), usuario.cliente_id]);
    if (rows.length === 0) throw noDisponible(usuario, "clientes", `al cliente "${cliente}"`);
    return lista(`clientes que coinciden con "${cliente}"`, rows, comoTexto, "\n\n");
  },
});

const comoTexto = (c: Cliente) =>
  [
    `Cliente: ${c.nombre} (${c.id})`,
    `Teléfono: ${ocultarTelefono(c.telefono)}`,
    `Correo: ${ocultarCorreo(c.correo)}`,
    `Dirección: ${ocultarDireccion(c.direccion)}`,
  ].join("\n");
