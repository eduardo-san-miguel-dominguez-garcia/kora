import { z } from "zod";
import { db } from "@kora/database/connection";
import { formatDate } from "@kora/common/dates";
import { COUNT, formatStatus, list, emptyList, MAX_ROWS } from "../format.ts";
import { maskInText } from "../mask.ts";
import { requireCustomer } from "./ids.ts";
import { defineTool, notAvailable, seesAll } from "./tool.ts";

type Ticket = {
  id: string;
  customer_id: string | null;
  customer_name: string | null;
  shipment_id: string | null;
  subject: string;
  status: string;
  assignee: string | null;
  opened_by: string | null;
  date: string;
  total: number;
};

// $3: ve los tickets de todos. $4: el cliente de quien pregunta. $5: el cliente que se busca. Los abiertos van primero.
const QUERY = `
  SELECT t.id, t.customer_id, c.name AS customer_name, t.shipment_id, t.subject, t.status,
         e.name AS assignee, u.name || ' (' || u.id || ')' AS opened_by, t.date, ${COUNT}
  FROM tickets t
  LEFT JOIN customers c ON c.id = t.customer_id
  LEFT JOIN employees e ON e.id = t.assigned_to
  LEFT JOIN users u ON u.id = t.opened_by
  WHERE ($1::text IS NULL OR t.id = $1)
    AND ($2::text IS NULL OR t.shipment_id = $2)
    AND ($3::boolean OR t.customer_id = $4)
    AND ($5::text IS NULL OR t.customer_id = $5)
    AND ($6::text IS NULL OR t.status = $6)
  ORDER BY t.status = 'open' DESC, t.date DESC, t.id DESC
  LIMIT ${MAX_ROWS}`;

export const getTickets = defineTool({
  name: "get_tickets",
  type: "query",
  permission: "tickets",
  description:
    "Consulta tickets: asunto, estado, fecha y envío. Busca por ID de ticket o de envío, de cliente o por estado. Sin ninguno, lista los que la persona puede ver.",
  parameters: z.object({
    ticket_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del ticket, por ejemplo TIC-000."),
    shipment_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del envío, por ejemplo ENV-0000."),
    customer_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del cliente, por ejemplo CLI-000, para ver solo lo de ese cliente."),
    status: z.enum(["open", "closed"]).optional().describe("Solo los tickets con ese estado. open: abiertos. closed: cerrados."),
  }),
  async run(user, { ticket_id, shipment_id, customer_id, status }) {
    const all = seesAll(user, "tickets");
    const { rows } = await db.query<Ticket>(QUERY, [ticket_id ?? null, shipment_id ?? null, all, user.customer_id, customer_id ?? null, status ?? null]);
    // Lo que se buscó, para decirlo en el total o si no hay nada.
    const withStatus = status ? ` con estado "${formatStatus(status)}"` : "";
    const filters = (shipment_id ? ` del envío ${shipment_id}` : "") + (customer_id ? ` del cliente ${customer_id}` : "") + withStatus;
    if (rows.length) return list(`tickets${filters}`, rows, (ticket) => toText(ticket, all));
    if (customer_id) await requireCustomer(user, "tickets", all, customer_id);
    if (ticket_id) throw notAvailable(user, "tickets", `el ticket ${ticket_id}${filters}`);
    if (shipment_id) throw notAvailable(user, "tickets", `ningún ticket${filters}`);
    if (customer_id) return `El cliente ${customer_id} sí existe, pero no tiene tickets${withStatus}.`;
    return emptyList(`No hay tickets${withStatus}.`);
  },
});

// Un cliente ve completo lo que él escribió. Los empleados ven ocultos los datos personales del asunto.
const toText = (t: Ticket, all: boolean) =>
  [
    `${t.id}: "${all ? maskInText(t.subject) : t.subject}"`,
    ...(all && t.customer_id ? [`cliente ${t.customer_name} (${t.customer_id})`] : []),
    ...(t.shipment_id ? [`envío ${t.shipment_id}`] : []),
    `estado: ${formatStatus(t.status)}`,
    ...(all ? [`asignado a ${t.assignee ?? "nadie todavía"}`] : []),
    ...(all && t.opened_by ? [`abierto por ${t.opened_by}`] : []),
    `fecha: ${formatDate(t.date)}`,
  ].join(", ");
