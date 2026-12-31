// Aprobar y rechazar son la misma operación; solo cambia que nadie puede aprobar su propia solicitud.
import { z } from "zod";
import { enTransaccion } from "@kora/base-de-datos/conexion";
import { dineroLegible, estadoLegible } from "../formato.ts";
import { definir, noDisponible, Rechazo } from "./herramienta.ts";

type Solicitud = { envio_id: string; solicitado_por: string; monto_centavos: number; estado: string };

const parametros = z.object({
  reembolso_id: z.string().trim().toUpperCase().min(1).describe("ID de la solicitud, por ejemplo REE-000. Si solo tienes el del envío, búscalo con consultar_reembolsos."),
});

// FOR UPDATE: si dos supervisores la resuelven a la vez, el segundo espera y después la encuentra ya resuelta.
const SOLICITUD = "SELECT envio_id, solicitado_por, monto_centavos, estado FROM reembolsos WHERE id = $1 FOR UPDATE";

export const aprobarReembolso = definir({
  nombre: "aprobar_reembolso",
  tipo: "accion",
  permiso: "resolver_reembolsos",
  descripcion: "Aprueba una solicitud de reembolso pendiente que no haya hecho la misma persona.",
  parametros,
  async usar(usuario, { reembolso_id }) {
    return enTransaccion(async (cliente) => {
      const { rows } = await cliente.query<Solicitud>(SOLICITUD, [reembolso_id]);
      const solicitud = rows[0];
      if (!solicitud) throw noDisponible(usuario, "resolver_reembolsos", `la solicitud ${reembolso_id}`);
      const motivos = [
        ...(solicitud.estado === "pendiente_aprobacion" ? [] : [yaResuelta(solicitud)]),
        ...(solicitud.solicitado_por === usuario.id ? ["La hizo esta misma persona, y nadie puede aprobar su propia solicitud."] : []),
      ];
      if (motivos.length) throw new Rechazo(`No se aprobó ${reembolso_id}. Motivos:\n${motivos.map((motivo) => `- ${motivo}`).join("\n")}`, reembolso_id);
      await cliente.query("UPDATE reembolsos SET estado = 'aprobado_supervisor', aprobado_por = $2 WHERE id = $1", [reembolso_id, usuario.id]);
      return { estado: "aprobada", id: reembolso_id, texto: `${resumen(reembolso_id, solicitud)}: aprobada por supervisor.` };
    });
  },
});

export const rechazarReembolso = definir({
  nombre: "rechazar_reembolso",
  tipo: "accion",
  permiso: "resolver_reembolsos",
  descripcion: "Rechaza una solicitud de reembolso pendiente.",
  parametros,
  async usar(usuario, { reembolso_id }) {
    return enTransaccion(async (cliente) => {
      const { rows } = await cliente.query<Solicitud>(SOLICITUD, [reembolso_id]);
      const solicitud = rows[0];
      if (!solicitud) throw noDisponible(usuario, "resolver_reembolsos", `la solicitud ${reembolso_id}`);
      if (solicitud.estado !== "pendiente_aprobacion") throw new Rechazo(`No se rechazó ${reembolso_id}. ${yaResuelta(solicitud)}`, reembolso_id);
      await cliente.query("UPDATE reembolsos SET estado = 'rechazado_supervisor', rechazado_por = $2 WHERE id = $1", [reembolso_id, usuario.id]);
      return { estado: "hecha", id: reembolso_id, texto: `${resumen(reembolso_id, solicitud)}: rechazada por supervisor.` };
    });
  },
});

const yaResuelta = ({ estado }: Solicitud) => `No está pendiente de aprobación. Su estado es: ${estadoLegible(estado)}.`;

const resumen = (id: string, s: Solicitud) => `Solicitud ${id}, envío ${s.envio_id}, por ${dineroLegible(s.monto_centavos)}`;
