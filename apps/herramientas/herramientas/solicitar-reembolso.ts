import { z } from "zod";
import { enTransaccion } from "@kora/base-de-datos/conexion";
import { dineroLegible } from "../formato.ts";
import { definir, noDisponible, veTodos } from "./herramienta.ts";

// Sección 3.1 de docs/reglas.md, en centavos.
const MAXIMO_AUTOMATICO = 50_000;
const LIMITE = 100_000;

type Envio = { cliente_id: string; danado: boolean; valor_declarado_centavos: number };

// FOR UPDATE: si llegan dos solicitudes a la vez para el mismo envío, la segunda espera a que termine la primera.
// $2: ve los envíos de todos. $3: el cliente de quien pregunta.
const ENVIO = `
  SELECT cliente_id, danado, valor_declarado_centavos
  FROM envios
  WHERE id = $1
    AND ($2::boolean OR cliente_id = $3)
  FOR UPDATE`;

const VIGENTE = `
  SELECT id
  FROM reembolsos
  WHERE envio_id = $1
    AND estado IN ('aprobado_automatico', 'pendiente_aprobacion', 'aprobado_supervisor')`;

const GUARDAR = `
  INSERT INTO reembolsos (envio_id, cliente_id, solicitado_por, monto_centavos, estado, motivos_rechazo)
  VALUES ($1, $2, $3, $4, $5, $6)
  RETURNING id`;

export const solicitarReembolso = definir({
  nombre: "solicitar_reembolso",
  tipo: "accion",
  permiso: "reembolsos",
  descripcion:
    "Solicita el reembolso de un paquete dañado. El sistema decide si se aprueba, queda pendiente o se rechaza, y guarda la solicitud. Úsala aunque creas que se va a rechazar.",
  parametros: z.object({
    envio_id: z.string().trim().toUpperCase().min(1).describe("ID del envío que indicó la persona, por ejemplo ENV-0000."),
    // El máximo solo evita números que no caben en la base. El límite del negocio se revisa abajo.
    monto_mxn: z.number().positive().multipleOf(0.01).max(10_000_000).describe("Monto en pesos, exactamente el que indicó la persona, con sus centavos."),
  }),
  async usar(usuario, { envio_id, monto_mxn }) {
    const monto = Math.round(monto_mxn * 100);
    return enTransaccion(async (cliente) => {
      const { rows: envios } = await cliente.query<Envio>(ENVIO, [envio_id, veTodos(usuario, "reembolsos"), usuario.cliente_id]);
      const envio = envios[0];
      if (!envio) throw noDisponible(usuario, "reembolsos", `el envío ${envio_id}`);
      const { rows: vigentes } = await cliente.query<{ id: string }>(VIGENTE, [envio_id]);

      // Se juntan todos los motivos, no solo el primero.
      const motivos: [string, string][] = [];
      if (monto > LIMITE) motivos.push(["supera_limite", `El monto supera el límite de ${dineroLegible(LIMITE)}.`]);
      if (monto > envio.valor_declarado_centavos) {
        motivos.push(["supera_valor_declarado", `El monto supera el valor declarado del envío, que es de ${dineroLegible(envio.valor_declarado_centavos)}.`]);
      }
      if (!envio.danado) motivos.push(["no_danado", "El paquete no está registrado como dañado."]);
      if (vigentes[0]) motivos.push(["solicitud_vigente", `El paquete ya tiene una solicitud vigente: ${vigentes[0].id}.`]);

      const estado = motivos.length ? "rechazado_backend" : monto <= MAXIMO_AUTOMATICO ? "aprobado_automatico" : "pendiente_aprobacion";
      const { rows } = await cliente.query<{ id: string }>(GUARDAR, [
        envio_id, envio.cliente_id, usuario.id, monto, estado, motivos.map(([motivo]) => motivo),
      ]);

      const { id } = rows[0]!;
      const solicitud = `Solicitud ${id}, envío ${envio_id}, por ${dineroLegible(monto)}`;
      if (estado === "aprobado_automatico") return { estado: "aprobada", id, texto: `${solicitud}: aprobada en automático.` };
      if (estado === "pendiente_aprobacion") {
        return { estado: "pendiente", id, texto: `${solicitud}: guardada y pendiente de que la apruebe un supervisor. Todavía no está reembolsada.` };
      }
      return {
        estado: "rechazada",
        id,
        texto: `${solicitud}: rechazada por el sistema. La solicitud quedó guardada. Motivos:\n${motivos.map(([, texto]) => `- ${texto}`).join("\n")}`,
      };
    });
  },
});
