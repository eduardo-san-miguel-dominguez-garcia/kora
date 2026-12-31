import { z } from "zod";
import { enTransaccion } from "@kora/base-de-datos/conexion";
import { definir, noDisponible, Rechazo, veTodos } from "./herramienta.ts";

// $2: ve los tickets de todos. $3: el cliente de quien pregunta.
// FOR SHARE: el envío y el cliente no pueden cambiar mientras se guarda el ticket.
const ENVIO = "SELECT cliente_id FROM envios WHERE id = $1 AND ($2::boolean OR cliente_id = $3) FOR SHARE";
const CLIENTE = "SELECT id FROM clientes WHERE id = $1 AND ($2::boolean OR id = $3) FOR SHARE";

export const abrirTicket = definir({
  nombre: "abrir_ticket",
  tipo: "accion",
  permiso: "tickets",
  descripcion: "Abre un ticket para que una persona del equipo lo atienda. También sirve para pasar con una persona a quien ya lo aceptó o lo pidió.",
  parametros: z.object({
    asunto: z.string().trim().min(1).max(300).describe("Qué necesita la persona, en una frase."),
    envio_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del envío, por ejemplo ENV-0000, solo si el ticket trata de uno."),
    cliente_id: z.string().trim().toUpperCase().min(1).optional().describe("Solo lo usan soporte y supervisor: ID del cliente, por ejemplo CLI-000, si el ticket es de uno y no hay envío."),
  }),
  async usar(usuario, { asunto, envio_id, cliente_id }) {
    const quien = [veTodos(usuario, "tickets"), usuario.cliente_id];
    return enTransaccion(async (cliente) => {
      if (cliente_id) {
        const { rowCount } = await cliente.query(CLIENTE, [cliente_id, ...quien]);
        if (!rowCount) throw noDisponible(usuario, "tickets", `al cliente ${cliente_id}`);
      }
      // El de un cliente siempre queda a su nombre. El de un empleado, al del cliente que indique o al dueño del envío.
      let dueno = usuario.cliente_id ?? cliente_id ?? null;
      if (envio_id) {
        const { rows } = await cliente.query<{ cliente_id: string }>(ENVIO, [envio_id, ...quien]);
        if (!rows[0]) throw noDisponible(usuario, "tickets", `el envío ${envio_id}`);
        if (dueno && dueno !== rows[0].cliente_id) throw new Rechazo(`El envío ${envio_id} no es del cliente ${dueno}.`);
        dueno = rows[0].cliente_id;
      }
      const { rows } = await cliente.query<{ id: string }>(
        "INSERT INTO tickets (cliente_id, envio_id, asunto, abierto_por) VALUES ($1, $2, $3, $4) RETURNING id",
        [dueno, envio_id ?? null, asunto, usuario.id],
      );
      const { id } = rows[0]!;
      return { estado: "hecha", id, texto: `Ticket ${id} abierto${envio_id ? ` para el envío ${envio_id}` : ""}. Lo atenderá una persona del equipo.` };
    });
  },
});
