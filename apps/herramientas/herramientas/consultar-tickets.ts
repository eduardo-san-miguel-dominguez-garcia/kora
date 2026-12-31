import { z } from "zod";
import { base } from "@kora/base-de-datos/conexion";
import { fechaLegible } from "@kora/comun/fechas";
import { CONTAR, estadoLegible, lista, listaVacia, MAXIMO } from "../formato.ts";
import { ocultarEnTexto } from "../ocultar.ts";
import { exigirCliente } from "./ids.ts";
import { definir, noDisponible, veTodos } from "./herramienta.ts";

type Ticket = {
  id: string;
  cliente_id: string | null;
  cliente_nombre: string | null;
  envio_id: string | null;
  asunto: string;
  estado: string;
  asignado: string | null;
  abierto_por: string | null;
  fecha: string;
  total: number;
};

// $3: ve los tickets de todos. $4: el cliente de quien pregunta. $5: el cliente que se busca. Los abiertos van primero.
const CONSULTA = `
  SELECT t.id, t.cliente_id, c.nombre AS cliente_nombre, t.envio_id, t.asunto, t.estado,
         e.nombre AS asignado, u.nombre || ' (' || u.id || ')' AS abierto_por, t.fecha, ${CONTAR}
  FROM tickets t
  LEFT JOIN clientes c ON c.id = t.cliente_id
  LEFT JOIN empleados e ON e.id = t.asignado_a
  LEFT JOIN usuarios u ON u.id = t.abierto_por
  WHERE ($1::text IS NULL OR t.id = $1)
    AND ($2::text IS NULL OR t.envio_id = $2)
    AND ($3::boolean OR t.cliente_id = $4)
    AND ($5::text IS NULL OR t.cliente_id = $5)
    AND ($6::text IS NULL OR t.estado = $6)
  ORDER BY t.estado = 'abierto' DESC, t.fecha DESC, t.id DESC
  LIMIT ${MAXIMO}`;

export const consultarTickets = definir({
  nombre: "consultar_tickets",
  tipo: "consulta",
  permiso: "tickets",
  descripcion:
    "Consulta tickets: asunto, estado, fecha y envío. Busca por ID de ticket o de envío, de cliente o por estado. Sin ninguno, lista los que la persona puede ver.",
  parametros: z.object({
    ticket_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del ticket, por ejemplo TIC-000."),
    envio_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del envío, por ejemplo ENV-0000."),
    cliente_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del cliente, por ejemplo CLI-000, para ver solo lo de ese cliente."),
    estado: z.enum(["abierto", "cerrado"]).optional().describe("Solo los tickets con ese estado."),
  }),
  async usar(usuario, { ticket_id, envio_id, cliente_id, estado }) {
    const todos = veTodos(usuario, "tickets");
    const { rows } = await base.query<Ticket>(CONSULTA, [ticket_id ?? null, envio_id ?? null, todos, usuario.cliente_id, cliente_id ?? null, estado ?? null]);
    // Lo que se buscó, para decirlo en el total o si no hay nada.
    const conEstado = estado ? ` con estado "${estadoLegible(estado)}"` : "";
    const filtros = (envio_id ? ` del envío ${envio_id}` : "") + (cliente_id ? ` del cliente ${cliente_id}` : "") + conEstado;
    if (rows.length) return lista(`tickets${filtros}`, rows, (ticket) => comoTexto(ticket, todos));
    if (cliente_id) await exigirCliente(usuario, "tickets", todos, cliente_id);
    if (ticket_id) throw noDisponible(usuario, "tickets", `el ticket ${ticket_id}${filtros}`);
    if (envio_id) throw noDisponible(usuario, "tickets", `ningún ticket${filtros}`);
    if (cliente_id) return `El cliente ${cliente_id} sí existe, pero no tiene tickets${conEstado}.`;
    return listaVacia(`No hay tickets${conEstado}.`);
  },
});

// Un cliente ve completo lo que él escribió. Los empleados ven ocultos los datos personales del asunto.
const comoTexto = (t: Ticket, todos: boolean) =>
  [
    `${t.id}: "${todos ? ocultarEnTexto(t.asunto) : t.asunto}"`,
    ...(todos && t.cliente_id ? [`cliente ${t.cliente_nombre} (${t.cliente_id})`] : []),
    ...(t.envio_id ? [`envío ${t.envio_id}`] : []),
    `estado: ${t.estado}`,
    ...(todos ? [`asignado a ${t.asignado ?? "nadie todavía"}`] : []),
    ...(todos && t.abierto_por ? [`abierto por ${t.abierto_por}`] : []),
    `fecha: ${fechaLegible(t.fecha)}`,
  ].join(", ");
