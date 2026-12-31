import { z } from "zod";
import { db } from "@kora/database/connection";
import { ROLE_NAMES } from "@kora/permissions";
import { defineTool } from "./tool.ts";

export const handOffToPerson = defineTool({
  name: "hand_off_to_person",
  type: "action",
  permission: "hand_off_to_person",
  description: "Le avisa al equipo que la persona quiere hablar con alguien. Úsala solo si ya lo aceptó o lo pidió.",
  parameters: z.object({
    reason: z.string().trim().min(1).max(300).describe("Qué necesita la persona, en una frase."),
  }),
  async run(user, { reason }) {
    // Es el aviso del sistema de la sección 2.1 de docs/reglas.md: "user_id" queda vacío y la referencia dice quién lo pidió.
    const { rows } = await db.query<{ id: number }>(
      "INSERT INTO notices (origin, message, reference) VALUES ('system', $1, $2) RETURNING id",
      [`${user.name} (${user.id}, ${ROLE_NAMES[user.role]}) pidió hablar con una persona: ${reason}`, user.id],
    );
    const { id } = rows[0]!;
    return { status: "done", id: String(id), text: `Aviso enviado al equipo. ID del aviso: ${id}. Una persona se pondrá en contacto.` };
  },
});
