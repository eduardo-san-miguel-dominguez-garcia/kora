import { z } from "zod";
import { inTransaction } from "@kora/database/connection";
import { defineTool, notAvailable, Rejection, seesAll } from "./tool.ts";

// $2: ve los tickets de todos. $3: el cliente de quien pregunta.
// FOR SHARE: el envío y el cliente no pueden cambiar mientras se guarda el ticket.
const SHIPMENT = "SELECT customer_id FROM shipments WHERE id = $1 AND ($2::boolean OR customer_id = $3) FOR SHARE";
const CUSTOMER = "SELECT id FROM customers WHERE id = $1 AND ($2::boolean OR id = $3) FOR SHARE";

export const openTicket = defineTool({
  name: "open_ticket",
  type: "action",
  permission: "tickets",
  description: "Abre un ticket para que una persona del equipo lo atienda. También sirve para pasar con una persona a quien ya lo aceptó o lo pidió.",
  parameters: z.object({
    subject: z.string().trim().min(1).max(300).describe("Qué necesita la persona, en una frase."),
    shipment_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del envío, por ejemplo ENV-0000, solo si el ticket trata de uno."),
    customer_id: z.string().trim().toUpperCase().min(1).optional().describe("Solo lo usan soporte y supervisor: ID del cliente, por ejemplo CLI-000, si el ticket es de uno y no hay envío."),
  }),
  async run(user, { subject, shipment_id, customer_id }) {
    const who = [seesAll(user, "tickets"), user.customer_id];
    return inTransaction(async (client) => {
      if (customer_id) {
        const { rowCount } = await client.query(CUSTOMER, [customer_id, ...who]);
        if (!rowCount) throw notAvailable(user, "tickets", `al cliente ${customer_id}`);
      }
      // El de un cliente siempre queda a su nombre. El de un empleado, al del cliente que indique o al dueño del envío.
      let owner = user.customer_id ?? customer_id ?? null;
      if (shipment_id) {
        const { rows } = await client.query<{ customer_id: string }>(SHIPMENT, [shipment_id, ...who]);
        if (!rows[0]) throw notAvailable(user, "tickets", `el envío ${shipment_id}`);
        if (owner && owner !== rows[0].customer_id) throw new Rejection(`El envío ${shipment_id} no es del cliente ${owner}.`);
        owner = rows[0].customer_id;
      }
      const { rows } = await client.query<{ id: string }>(
        "INSERT INTO tickets (customer_id, shipment_id, subject, opened_by) VALUES ($1, $2, $3, $4) RETURNING id",
        [owner, shipment_id ?? null, subject, user.id],
      );
      const { id } = rows[0]!;
      return { status: "done", id, text: `Ticket ${id} abierto${shipment_id ? ` para el envío ${shipment_id}` : ""}. Lo atenderá una persona del equipo.` };
    });
  },
});
