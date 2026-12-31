import { z } from "zod";
import { base } from "@kora/base-de-datos/conexion";
import { definir } from "./herramienta.ts";

export const pasarConPersona = definir({
  nombre: "pasar_con_persona",
  tipo: "accion",
  permiso: "pasar_con_persona",
  descripcion: "Le avisa al equipo que la persona quiere hablar con alguien. Úsala solo si ya lo aceptó o lo pidió.",
  parametros: z.object({
    motivo: z.string().trim().min(1).max(300).describe("Qué necesita la persona, en una frase."),
  }),
  async usar(usuario, { motivo }) {
    // Es el aviso del sistema de la sección 2.1 de docs/reglas.md: "usuario" queda vacío y la referencia dice quién lo pidió.
    const { rows } = await base.query<{ id: number }>(
      "INSERT INTO avisos (origen, mensaje, referencia) VALUES ('sistema', $1, $2) RETURNING id",
      [`${usuario.nombre} (${usuario.id}, ${usuario.rol}) pidió hablar con una persona: ${motivo}`, usuario.id],
    );
    const { id } = rows[0]!;
    return { estado: "hecha", id: String(id), texto: `Aviso enviado al equipo. ID del aviso: ${id}. Una persona se pondrá en contacto.` };
  },
});
