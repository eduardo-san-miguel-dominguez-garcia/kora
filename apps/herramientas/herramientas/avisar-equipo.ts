import { z } from "zod";
import { enTransaccion } from "@kora/base-de-datos/conexion";
import { definir, noDisponible } from "./herramienta.ts";

// La referencia debe existir: así un ID mal escrito no llega al equipo.
const REFERENCIA = `
  SELECT FROM (
    SELECT id FROM envios UNION ALL SELECT id FROM tickets
    UNION ALL SELECT id FROM reembolsos UNION ALL SELECT id FROM clientes
  ) AS registros
  WHERE id = $1`;

export const avisarEquipo = definir({
  nombre: "avisar_equipo",
  tipo: "accion",
  permiso: "avisar_equipo",
  descripcion: "Manda un aviso al equipo por el canal interno.",
  parametros: z.object({
    mensaje: z.string().trim().min(1).max(500).describe("Lo que la persona quiere avisar."),
    referencia: z.string().trim().toUpperCase().min(1).optional().describe("ID del envío, ticket, reembolso o cliente del que trata el aviso, por ejemplo ENV-0000. Omítelo si no trata de ninguno."),
  }),
  async usar(usuario, { mensaje, referencia }) {
    return enTransaccion(async (cliente) => {
      if (referencia && !(await cliente.query(REFERENCIA, [referencia])).rowCount) {
        throw noDisponible(usuario, "avisar_equipo", `el registro ${referencia}`);
      }
      // Sin un registro del cual hablar, la referencia es quien manda el aviso.
      const { rows } = await cliente.query<{ id: number }>(
        "INSERT INTO avisos (origen, usuario, mensaje, referencia) VALUES ('usuario', $1, $2, $3) RETURNING id",
        [usuario.id, mensaje, referencia ?? usuario.id],
      );
      const { id } = rows[0]!;
      return { estado: "hecha", id: String(id), texto: `Aviso enviado al equipo${referencia ? ` sobre ${referencia}` : ""}. ID del aviso: ${id}.` };
    });
  },
});
