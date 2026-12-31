import { z } from "zod";
import { inTransaction } from "@kora/database/connection";
import { defineTool, notAvailable } from "./tool.ts";

// La referencia debe existir: así un ID mal escrito no llega al equipo.
const REFERENCE = `
  SELECT FROM (
    SELECT id FROM shipments UNION ALL SELECT id FROM tickets
    UNION ALL SELECT id FROM refunds UNION ALL SELECT id FROM customers
  ) AS records
  WHERE id = $1`;

export const notifyTeam = defineTool({
  name: "notify_team",
  type: "action",
  permission: "notify_team",
  description: "Manda un aviso al equipo por el canal interno.",
  parameters: z.object({
    message: z.string().trim().min(1).max(500).describe("Lo que la persona quiere avisar."),
    reference: z.string().trim().toUpperCase().min(1).optional().describe("ID del envío, ticket, reembolso o cliente del que trata el aviso, por ejemplo ENV-0000. Omítelo si no trata de ninguno."),
  }),
  async run(user, { message, reference }) {
    return inTransaction(async (client) => {
      if (reference && !(await client.query(REFERENCE, [reference])).rowCount) {
        throw notAvailable(user, "notify_team", `el registro ${reference}`);
      }
      // Sin un registro del cual hablar, la referencia es quien manda el aviso.
      const { rows } = await client.query<{ id: number }>(
        "INSERT INTO notices (origin, user_id, message, reference) VALUES ('user', $1, $2, $3) RETURNING id",
        [user.id, message, reference ?? user.id],
      );
      const { id } = rows[0]!;
      return { status: "done", id: String(id), text: `Aviso enviado al equipo${reference ? ` sobre ${reference}` : ""}. ID del aviso: ${id}.` };
    });
  },
});
