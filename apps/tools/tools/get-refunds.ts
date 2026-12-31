import { z } from "zod";
import { db } from "@kora/database/connection";
import { formatDate } from "@kora/common/dates";
import { COUNT, formatMoney, formatStatus, list, emptyList, MAX_ROWS } from "../format.ts";
import { requireCustomer } from "./ids.ts";
import { defineTool, notAvailable, seesAll } from "./tool.ts";

type Refund = {
  id: string;
  shipment_id: string;
  customer_id: string;
  customer_name: string;
  requester: string;
  resolved_by: string | null;
  amount_cents: number;
  status: string;
  rejection_reasons: string[];
  ticket_id: string | null;
  date: string;
  total: number;
};

// $3: ve las solicitudes de todos. $4: el cliente de quien pregunta. $5: el cliente que se busca. Las pendientes van primero.
const QUERY = `
  SELECT r.id, r.shipment_id, r.customer_id, c.name AS customer_name,
         s.name || ' (' || s.id || ')' AS requester, q.name || ' (' || q.id || ')' AS resolved_by,
         r.amount_cents, r.status, r.rejection_reasons, r.ticket_id, r.date, ${COUNT}
  FROM refunds r
  JOIN customers c ON c.id = r.customer_id
  JOIN users s ON s.id = r.requested_by
  LEFT JOIN users q ON q.id = coalesce(r.approved_by, r.rejected_by)
  WHERE ($1::text IS NULL OR r.id = $1)
    AND ($2::text IS NULL OR r.shipment_id = $2)
    AND ($3::boolean OR r.customer_id = $4)
    AND ($5::text IS NULL OR r.customer_id = $5)
    AND ($6::text IS NULL OR r.status = $6)
  ORDER BY r.status = 'pending_approval' DESC, r.date DESC, r.id DESC
  LIMIT ${MAX_ROWS}`;

const REASONS: Record<string, string> = {
  exceeds_limit: "supera el límite de $1,000.00",
  exceeds_declared_value: "supera el valor declarado del envío",
  not_damaged: "el paquete no está registrado como dañado",
  active_request_exists: "el paquete ya tenía una solicitud vigente",
};

export const getRefunds = defineTool({
  name: "get_refunds",
  type: "query",
  permission: "refunds",
  description:
    "Consulta solicitudes de reembolso: monto, estado, fecha y motivos de rechazo. Busca por ID de solicitud o de envío, de cliente o por estado. Sin ninguno, lista las que la persona puede ver.",
  parameters: z.object({
    refund_id: z.string().trim().toUpperCase().min(1).optional().describe("ID de la solicitud, por ejemplo REE-000."),
    shipment_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del envío, por ejemplo ENV-0000."),
    customer_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del cliente, por ejemplo CLI-000, para ver solo lo de ese cliente."),
    status: z.enum(["pending_approval", "auto_approved", "supervisor_approved", "backend_rejected", "supervisor_rejected"]).optional().describe("Solo las solicitudes con ese estado. pending_approval: falta que la apruebe un supervisor. auto_approved: aprobada en automático. supervisor_approved y supervisor_rejected: la aprobó o la rechazó un supervisor. backend_rejected: la rechazó el sistema."),
  }),
  async run(user, { refund_id, shipment_id, customer_id, status }) {
    const all = seesAll(user, "refunds");
    const { rows } = await db.query<Refund>(QUERY, [refund_id ?? null, shipment_id ?? null, all, user.customer_id, customer_id ?? null, status ?? null]);
    // Lo que se buscó, para decirlo en el total o si no hay nada.
    const withStatus = status ? ` con estado "${formatStatus(status)}"` : "";
    const filters = (shipment_id ? ` del envío ${shipment_id}` : "") + (customer_id ? ` del cliente ${customer_id}` : "") + withStatus;
    if (rows.length) return list(`solicitudes de reembolso${filters}`, rows, (refund) => toText(refund, all));
    if (customer_id) await requireCustomer(user, "refunds", all, customer_id);
    if (refund_id) throw notAvailable(user, "refunds", `la solicitud ${refund_id}${filters}`);
    if (shipment_id) throw notAvailable(user, "refunds", `ninguna solicitud${filters}`);
    if (customer_id) return `El cliente ${customer_id} sí existe, pero no tiene solicitudes de reembolso${withStatus}.`;
    return emptyList(`No hay solicitudes de reembolso${withStatus}.`);
  },
});

const toText = (r: Refund, all: boolean) =>
  [
    `${r.id}: envío ${r.shipment_id}`,
    ...(all ? [`cliente ${r.customer_name} (${r.customer_id})`, `solicitada por ${r.requester}`] : []),
    formatMoney(r.amount_cents),
    `estado: ${r.status === "backend_rejected" ? "rechazado por el sistema" : formatStatus(r.status)}`,
    ...(all && r.resolved_by ? [`resuelta por ${r.resolved_by}`] : []),
    ...(r.rejection_reasons.length ? [`motivos: ${r.rejection_reasons.map((reason) => REASONS[reason] ?? reason).join("; ")}`] : []),
    ...(r.ticket_id ? [`ticket ${r.ticket_id}`] : []),
    `fecha: ${formatDate(r.date)}`,
  ].join(", ");
