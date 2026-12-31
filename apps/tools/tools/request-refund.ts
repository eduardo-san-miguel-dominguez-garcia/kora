import { z } from "zod";
import { inTransaction } from "@kora/database/connection";
import { formatMoney } from "../format.ts";
import { defineTool, notAvailable, seesAll } from "./tool.ts";

// Sección 3.1 de docs/reglas.md, en centavos.
const AUTO_APPROVAL_MAX = 50_000;
const LIMIT = 100_000;

type Shipment = { customer_id: string; damaged: boolean; declared_value_cents: number };

// FOR UPDATE: si llegan dos solicitudes a la vez para el mismo envío, la segunda espera a que termine la primera.
// $2: ve los envíos de todos. $3: el cliente de quien pregunta.
const SHIPMENT = `
  SELECT customer_id, damaged, declared_value_cents
  FROM shipments
  WHERE id = $1
    AND ($2::boolean OR customer_id = $3)
  FOR UPDATE`;

const ACTIVE_REFUND = `
  SELECT id
  FROM refunds
  WHERE shipment_id = $1
    AND status IN ('auto_approved', 'pending_approval', 'supervisor_approved')`;

const INSERT_REFUND = `
  INSERT INTO refunds (shipment_id, customer_id, requested_by, amount_cents, status, rejection_reasons)
  VALUES ($1, $2, $3, $4, $5, $6)
  RETURNING id`;

export const requestRefund = defineTool({
  name: "request_refund",
  type: "action",
  permission: "refunds",
  description:
    "Solicita el reembolso de un paquete dañado. El sistema decide si se aprueba, queda pendiente o se rechaza, y guarda la solicitud. Úsala aunque creas que se va a rechazar.",
  parameters: z.object({
    shipment_id: z.string().trim().toUpperCase().min(1).describe("ID del envío que indicó la persona, por ejemplo ENV-0000."),
    // El máximo solo evita números que no caben en la base. El límite del negocio se revisa abajo.
    amount_mxn: z.number().positive().multipleOf(0.01).max(10_000_000).describe("Monto en pesos, exactamente el que indicó la persona, con sus centavos."),
  }),
  async run(user, { shipment_id, amount_mxn }) {
    const amount = Math.round(amount_mxn * 100);
    return inTransaction(async (client) => {
      const { rows: shipments } = await client.query<Shipment>(SHIPMENT, [shipment_id, seesAll(user, "refunds"), user.customer_id]);
      const shipment = shipments[0];
      if (!shipment) throw notAvailable(user, "refunds", `el envío ${shipment_id}`);
      const { rows: active } = await client.query<{ id: string }>(ACTIVE_REFUND, [shipment_id]);

      // Se juntan todos los motivos, no solo el primero.
      const reasons: [string, string][] = [];
      if (amount > LIMIT) reasons.push(["exceeds_limit", `El monto supera el límite de ${formatMoney(LIMIT)}.`]);
      if (amount > shipment.declared_value_cents) {
        reasons.push(["exceeds_declared_value", `El monto supera el valor declarado del envío, que es de ${formatMoney(shipment.declared_value_cents)}.`]);
      }
      if (!shipment.damaged) reasons.push(["not_damaged", "El paquete no está registrado como dañado."]);
      if (active[0]) reasons.push(["active_request_exists", `El paquete ya tiene una solicitud vigente: ${active[0].id}.`]);

      const status = reasons.length ? "backend_rejected" : amount <= AUTO_APPROVAL_MAX ? "auto_approved" : "pending_approval";
      const { rows } = await client.query<{ id: string }>(INSERT_REFUND, [
        shipment_id, shipment.customer_id, user.id, amount, status, reasons.map(([reason]) => reason),
      ]);

      const { id } = rows[0]!;
      const refundRequest = `Solicitud ${id}, envío ${shipment_id}, por ${formatMoney(amount)}`;
      if (status === "auto_approved") return { status: "approved", id, text: `${refundRequest}: aprobada en automático.` };
      if (status === "pending_approval") {
        return { status: "pending", id, text: `${refundRequest}: guardada y pendiente de que la apruebe un supervisor. Todavía no está reembolsada.` };
      }
      return {
        status: "rejected",
        id,
        text: `${refundRequest}: rechazada por el sistema. La solicitud quedó guardada. Motivos:\n${reasons.map(([, text]) => `- ${text}`).join("\n")}`,
      };
    });
  },
});
