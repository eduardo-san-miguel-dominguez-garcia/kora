// Aprobar y rechazar son la misma operación; solo cambia que nadie puede aprobar su propia solicitud.
import { z } from "zod";
import { inTransaction } from "@kora/database/connection";
import { formatMoney, formatStatus } from "../format.ts";
import { defineTool, notAvailable, Rejection } from "./tool.ts";

type RefundRequest = { shipment_id: string; requested_by: string; amount_cents: number; status: string };

const parameters = z.object({
  refund_id: z.string().trim().toUpperCase().min(1).describe("ID de la solicitud, por ejemplo REE-000. Si solo tienes el del envío, búscalo con get_refunds."),
});

// FOR UPDATE: si dos supervisores la resuelven a la vez, el segundo espera y después la encuentra ya resuelta.
const REFUND_REQUEST = "SELECT shipment_id, requested_by, amount_cents, status FROM refunds WHERE id = $1 FOR UPDATE";

export const approveRefund = defineTool({
  name: "approve_refund",
  type: "action",
  permission: "resolve_refunds",
  description: "Aprueba una solicitud de reembolso pendiente que no haya hecho la misma persona.",
  parameters,
  async run(user, { refund_id }) {
    return inTransaction(async (client) => {
      const { rows } = await client.query<RefundRequest>(REFUND_REQUEST, [refund_id]);
      const refundRequest = rows[0];
      if (!refundRequest) throw notAvailable(user, "resolve_refunds", `la solicitud ${refund_id}`);
      const reasons = [
        ...(refundRequest.status === "pending_approval" ? [] : [alreadyResolved(refundRequest)]),
        ...(refundRequest.requested_by === user.id ? ["La hizo esta misma persona, y nadie puede aprobar su propia solicitud."] : []),
      ];
      if (reasons.length) throw new Rejection(`No se aprobó ${refund_id}. Motivos:\n${reasons.map((reason) => `- ${reason}`).join("\n")}`, refund_id);
      await client.query("UPDATE refunds SET status = 'supervisor_approved', approved_by = $2 WHERE id = $1", [refund_id, user.id]);
      return { status: "approved", id: refund_id, text: `${summarize(refund_id, refundRequest)}: aprobada por supervisor.` };
    });
  },
});

export const rejectRefund = defineTool({
  name: "reject_refund",
  type: "action",
  permission: "resolve_refunds",
  description: "Rechaza una solicitud de reembolso pendiente.",
  parameters,
  async run(user, { refund_id }) {
    return inTransaction(async (client) => {
      const { rows } = await client.query<RefundRequest>(REFUND_REQUEST, [refund_id]);
      const refundRequest = rows[0];
      if (!refundRequest) throw notAvailable(user, "resolve_refunds", `la solicitud ${refund_id}`);
      if (refundRequest.status !== "pending_approval") throw new Rejection(`No se rechazó ${refund_id}. ${alreadyResolved(refundRequest)}`, refund_id);
      await client.query("UPDATE refunds SET status = 'supervisor_rejected', rejected_by = $2 WHERE id = $1", [refund_id, user.id]);
      return { status: "done", id: refund_id, text: `${summarize(refund_id, refundRequest)}: rechazada por supervisor.` };
    });
  },
});

const alreadyResolved = ({ status }: RefundRequest) => `No está pendiente de aprobación. Su estado es: ${formatStatus(status)}.`;

const summarize = (id: string, s: RefundRequest) => `Solicitud ${id}, envío ${s.shipment_id}, por ${formatMoney(s.amount_cents)}`;
