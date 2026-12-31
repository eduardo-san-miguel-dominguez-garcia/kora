import { z } from "zod";
import { base } from "@kora/base-de-datos/conexion";
import { fechaLegible } from "@kora/comun/fechas";
import { CONTAR, dineroLegible, estadoLegible, lista, listaVacia, MAXIMO } from "../formato.ts";
import { ocultarDireccion, ocultarTelefono } from "../ocultar.ts";
import { exigirCliente } from "./ids.ts";
import { definir, noDisponible, veTodos } from "./herramienta.ts";

type Envio = {
  id: string;
  cliente_id: string;
  cliente_nombre: string;
  cliente_telefono: string;
  cliente_direccion: string;
  estado: string;
  danado: boolean;
  valor_declarado_centavos: number;
  origen: string;
  destino: string;
  destinatario_nombre: string;
  destinatario_telefono: string;
  destinatario_direccion: string;
  fecha_registro: string;
  fecha_estimada: string;
  fecha_entrega: string | null;
  total: number;
};

// $2: ve los envíos de todos. $3: el cliente de quien pregunta. $4: el cliente que se busca. $5: solo los que no se han entregado.
const CONSULTA = `
  SELECT e.id, e.cliente_id, e.estado, e.danado, e.valor_declarado_centavos, e.origen, e.destino,
         e.destinatario_nombre, e.destinatario_telefono, e.destinatario_direccion,
         e.fecha_registro, e.fecha_estimada, e.fecha_entrega,
         c.nombre AS cliente_nombre, c.telefono AS cliente_telefono, c.direccion AS cliente_direccion, ${CONTAR}
  FROM envios e
  JOIN clientes c ON c.id = e.cliente_id
  WHERE ($1::text IS NULL OR e.id = $1)
    AND ($2::boolean OR e.cliente_id = $3)
    AND ($4::text IS NULL OR e.cliente_id = $4)
    AND (NOT $5::boolean OR e.estado <> 'entregado')
  ORDER BY e.fecha_registro DESC, e.id
  LIMIT ${MAXIMO}`;

export const rastrearEnvio = definir({
  nombre: "rastrear_envio",
  tipo: "consulta",
  permiso: "envios",
  descripcion:
    "Consulta un envío por su ID: estado, fechas, origen, destino, destinatario y si tiene un daño registrado. Sin ID, lista los envíos que la persona puede ver, o solo los de un cliente con cliente_id o los que no se han entregado con sin_entregar.",
  parametros: z.object({
    envio_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del envío, por ejemplo ENV-0000. Omítelo para listar los envíos."),
    cliente_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del cliente, por ejemplo CLI-000, para ver solo lo de ese cliente."),
    sin_entregar: z.boolean().optional().describe("true para ver solo los envíos que no se han entregado."),
  }),
  async usar(usuario, { envio_id, cliente_id, sin_entregar = false }) {
    const todos = veTodos(usuario, "envios");
    const { rows } = await base.query<Envio>(CONSULTA, [envio_id ?? null, todos, usuario.cliente_id, cliente_id ?? null, sin_entregar]);

    if (rows.length === 0 && cliente_id) await exigirCliente(usuario, "envios", todos, cliente_id);
    // Lo que se buscó, para decirlo en el total o si no hay nada.
    const filtros = (sin_entregar ? " sin entregar" : "") + (cliente_id ? ` del cliente ${cliente_id}` : "");
    if (envio_id) {
      if (!rows[0]) throw noDisponible(usuario, "envios", `el envío ${envio_id}${filtros}`);
      return detalle(rows[0], todos);
    }
    if (rows.length) return lista(`envíos${filtros}`, rows, (envio) => resumen(envio, todos));
    return cliente_id ? `El cliente ${cliente_id} sí existe, pero no tiene envíos${sin_entregar ? " sin entregar" : ""}.` : listaVacia(`No hay envíos${filtros}.`);
  },
});

const resumen = (e: Envio, todos: boolean) =>
  [
    e.id,
    ...(todos ? [`cliente ${e.cliente_id}`] : []),
    estadoLegible(e.estado),
    `destino ${e.destino}`,
    e.fecha_entrega ? `entregado el ${fechaLegible(e.fecha_entrega)}` : `entrega estimada el ${fechaLegible(e.fecha_estimada)}`,
  ].join(", ");

function detalle(e: Envio, todos: boolean): string {
  // Un cliente ve completos sus propios datos: solo los que son iguales a los de su cuenta.
  const telefonoPropio = !todos && e.destinatario_telefono === e.cliente_telefono;
  const direccionPropia = !todos && e.destinatario_direccion === e.cliente_direccion;
  return [
    // Lo que se contesta cuando preguntan dónde va, ya junto: así Kora no omite el estado.
    e.fecha_entrega
      ? `El envío ${e.id} está ${estadoLegible(e.estado)} en ${e.destino} desde el ${fechaLegible(e.fecha_entrega)}.`
      : `El envío ${e.id} está ${estadoLegible(e.estado)}, con destino a ${e.destino} y entrega estimada para el ${fechaLegible(e.fecha_estimada)}.`,
    `Envío: ${e.id}`,
    ...(todos ? [`Cliente: ${e.cliente_nombre} (${e.cliente_id})`] : []),
    `Estado: ${estadoLegible(e.estado)}`,
    `Origen: ${e.origen}`,
    `Destino: ${e.destino}`,
    `Fecha de registro: ${fechaLegible(e.fecha_registro)}`,
    `Fecha estimada de entrega: ${fechaLegible(e.fecha_estimada)}`,
    `Fecha de entrega: ${e.fecha_entrega ? fechaLegible(e.fecha_entrega) : "todavía no se entrega"}`,
    `Valor declarado: ${dineroLegible(e.valor_declarado_centavos)}`,
    `Daño registrado: ${e.danado ? "sí" : "no"}`,
    `Destinatario: ${e.destinatario_nombre}`,
    `Teléfono del destinatario: ${telefonoPropio ? e.destinatario_telefono : ocultarTelefono(e.destinatario_telefono)}`,
    `Dirección del destinatario: ${direccionPropia ? e.destinatario_direccion : ocultarDireccion(e.destinatario_direccion)}`,
  ].join("\n");
}
