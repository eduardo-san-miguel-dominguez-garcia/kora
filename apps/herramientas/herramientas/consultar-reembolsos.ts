import { z } from "zod";
import { base } from "@kora/base-de-datos/conexion";
import { fechaLegible } from "@kora/comun/fechas";
import { CONTAR, dineroLegible, estadoLegible, lista, listaVacia, MAXIMO } from "../formato.ts";
import { exigirCliente } from "./ids.ts";
import { definir, noDisponible, veTodos } from "./herramienta.ts";

type Reembolso = {
  id: string;
  envio_id: string;
  cliente_id: string;
  cliente_nombre: string;
  solicitante: string;
  resuelto_por: string | null;
  monto_centavos: number;
  estado: string;
  motivos_rechazo: string[];
  ticket_id: string | null;
  fecha: string;
  total: number;
};

// $3: ve las solicitudes de todos. $4: el cliente de quien pregunta. $5: el cliente que se busca. Las pendientes van primero.
const CONSULTA = `
  SELECT r.id, r.envio_id, r.cliente_id, c.nombre AS cliente_nombre,
         s.nombre || ' (' || s.id || ')' AS solicitante, q.nombre || ' (' || q.id || ')' AS resuelto_por,
         r.monto_centavos, r.estado, r.motivos_rechazo, r.ticket_id, r.fecha, ${CONTAR}
  FROM reembolsos r
  JOIN clientes c ON c.id = r.cliente_id
  JOIN usuarios s ON s.id = r.solicitado_por
  LEFT JOIN usuarios q ON q.id = coalesce(r.aprobado_por, r.rechazado_por)
  WHERE ($1::text IS NULL OR r.id = $1)
    AND ($2::text IS NULL OR r.envio_id = $2)
    AND ($3::boolean OR r.cliente_id = $4)
    AND ($5::text IS NULL OR r.cliente_id = $5)
    AND ($6::text IS NULL OR r.estado = $6)
  ORDER BY r.estado = 'pendiente_aprobacion' DESC, r.fecha DESC, r.id DESC
  LIMIT ${MAXIMO}`;

const MOTIVOS: Record<string, string> = {
  supera_limite: "supera el límite de $1,000.00",
  supera_valor_declarado: "supera el valor declarado del envío",
  no_danado: "el paquete no está registrado como dañado",
  solicitud_vigente: "el paquete ya tenía una solicitud vigente",
};

export const consultarReembolsos = definir({
  nombre: "consultar_reembolsos",
  tipo: "consulta",
  permiso: "reembolsos",
  descripcion:
    "Consulta solicitudes de reembolso: monto, estado, fecha y motivos de rechazo. Busca por ID de solicitud o de envío, de cliente o por estado. Sin ninguno, lista las que la persona puede ver.",
  parametros: z.object({
    reembolso_id: z.string().trim().toUpperCase().min(1).optional().describe("ID de la solicitud, por ejemplo REE-000."),
    envio_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del envío, por ejemplo ENV-0000."),
    cliente_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del cliente, por ejemplo CLI-000, para ver solo lo de ese cliente."),
    estado: z.enum(["pendiente_aprobacion", "aprobado_automatico", "aprobado_supervisor", "rechazado_backend", "rechazado_supervisor"]).optional().describe("Solo las solicitudes con ese estado. pendiente_aprobacion: falta que la apruebe un supervisor. rechazado_backend: la rechazó el sistema."),
  }),
  async usar(usuario, { reembolso_id, envio_id, cliente_id, estado }) {
    const todos = veTodos(usuario, "reembolsos");
    const { rows } = await base.query<Reembolso>(CONSULTA, [reembolso_id ?? null, envio_id ?? null, todos, usuario.cliente_id, cliente_id ?? null, estado ?? null]);
    // Lo que se buscó, para decirlo en el total o si no hay nada.
    const conEstado = estado ? ` con estado "${estadoLegible(estado)}"` : "";
    const filtros = (envio_id ? ` del envío ${envio_id}` : "") + (cliente_id ? ` del cliente ${cliente_id}` : "") + conEstado;
    if (rows.length) return lista(`solicitudes de reembolso${filtros}`, rows, (reembolso) => comoTexto(reembolso, todos));
    if (cliente_id) await exigirCliente(usuario, "reembolsos", todos, cliente_id);
    if (reembolso_id) throw noDisponible(usuario, "reembolsos", `la solicitud ${reembolso_id}${filtros}`);
    if (envio_id) throw noDisponible(usuario, "reembolsos", `ninguna solicitud${filtros}`);
    if (cliente_id) return `El cliente ${cliente_id} sí existe, pero no tiene solicitudes de reembolso${conEstado}.`;
    return listaVacia(`No hay solicitudes de reembolso${conEstado}.`);
  },
});

const comoTexto = (r: Reembolso, todos: boolean) =>
  [
    `${r.id}: envío ${r.envio_id}`,
    ...(todos ? [`cliente ${r.cliente_nombre} (${r.cliente_id})`, `solicitada por ${r.solicitante}`] : []),
    dineroLegible(r.monto_centavos),
    `estado: ${r.estado === "rechazado_backend" ? "rechazado por el sistema" : estadoLegible(r.estado)}`,
    ...(todos && r.resuelto_por ? [`resuelta por ${r.resuelto_por}`] : []),
    ...(r.motivos_rechazo.length ? [`motivos: ${r.motivos_rechazo.map((motivo) => MOTIVOS[motivo] ?? motivo).join("; ")}`] : []),
    ...(r.ticket_id ? [`ticket ${r.ticket_id}`] : []),
    `fecha: ${fechaLegible(r.fecha)}`,
  ].join(", ");
