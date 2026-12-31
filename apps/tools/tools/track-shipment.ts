import { z } from "zod";
import { db } from "@kora/database/connection";
import { formatDate } from "@kora/common/dates";
import { COUNT, formatMoney, formatStatus, list, emptyList, MAX_ROWS } from "../format.ts";
import { maskAddress, maskPhone } from "../mask.ts";
import { requireCustomer } from "./ids.ts";
import { defineTool, notAvailable, seesAll } from "./tool.ts";

type Shipment = {
  id: string;
  customer_id: string;
  customer_name: string;
  customer_phone: string;
  customer_address: string;
  status: string;
  damaged: boolean;
  declared_value_cents: number;
  origin: string;
  destination: string;
  recipient_name: string;
  recipient_phone: string;
  recipient_address: string;
  registration_date: string;
  estimated_date: string;
  delivery_date: string | null;
  total: number;
};

// $2: ve los envíos de todos. $3: el cliente de quien pregunta. $4: el cliente que se busca. $5: solo los que no se han entregado.
const QUERY = `
  SELECT e.id, e.customer_id, e.status, e.damaged, e.declared_value_cents, e.origin, e.destination,
         e.recipient_name, e.recipient_phone, e.recipient_address,
         e.registration_date, e.estimated_date, e.delivery_date,
         c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address, ${COUNT}
  FROM shipments e
  JOIN customers c ON c.id = e.customer_id
  WHERE ($1::text IS NULL OR e.id = $1)
    AND ($2::boolean OR e.customer_id = $3)
    AND ($4::text IS NULL OR e.customer_id = $4)
    AND (NOT $5::boolean OR e.status <> 'delivered')
  ORDER BY e.registration_date DESC, e.id
  LIMIT ${MAX_ROWS}`;

export const trackShipment = defineTool({
  name: "track_shipment",
  type: "query",
  permission: "shipments",
  description:
    "Consulta un envío por su ID: estado, fechas, origen, destino, destinatario y si tiene un daño registrado. Sin ID, lista los envíos que la persona puede ver, o solo los de un cliente con customer_id o los que no se han entregado con undelivered.",
  parameters: z.object({
    shipment_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del envío, por ejemplo ENV-0000. Omítelo para listar los envíos."),
    customer_id: z.string().trim().toUpperCase().min(1).optional().describe("ID del cliente, por ejemplo CLI-000, para ver solo lo de ese cliente."),
    undelivered: z.boolean().optional().describe("true para ver solo los envíos que no se han entregado."),
  }),
  async run(user, { shipment_id, customer_id, undelivered = false }) {
    const all = seesAll(user, "shipments");
    const { rows } = await db.query<Shipment>(QUERY, [shipment_id ?? null, all, user.customer_id, customer_id ?? null, undelivered]);

    if (rows.length === 0 && customer_id) await requireCustomer(user, "shipments", all, customer_id);
    // Lo que se buscó, para decirlo en el total o si no hay nada.
    const filters = (undelivered ? " sin entregar" : "") + (customer_id ? ` del cliente ${customer_id}` : "");
    if (shipment_id) {
      if (!rows[0]) throw notAvailable(user, "shipments", `el envío ${shipment_id}${filters}`);
      return details(rows[0], all);
    }
    if (rows.length) return list(`envíos${filters}`, rows, (shipment) => summarize(shipment, all));
    return customer_id ? `El cliente ${customer_id} sí existe, pero no tiene envíos${undelivered ? " sin entregar" : ""}.` : emptyList(`No hay envíos${filters}.`);
  },
});

const summarize = (e: Shipment, all: boolean) =>
  [
    e.id,
    ...(all ? [`cliente ${e.customer_id}`] : []),
    formatStatus(e.status),
    `destino ${e.destination}`,
    e.delivery_date ? `entregado el ${formatDate(e.delivery_date)}` : `entrega estimada el ${formatDate(e.estimated_date)}`,
  ].join(", ");

function details(e: Shipment, all: boolean): string {
  // Un cliente ve completos sus propios datos: solo los que son iguales a los de su cuenta.
  const ownPhone = !all && e.recipient_phone === e.customer_phone;
  const ownAddress = !all && e.recipient_address === e.customer_address;
  return [
    // Lo que se contesta cuando preguntan dónde va, ya junto: así Kora no omite el estado.
    e.delivery_date
      ? `El envío ${e.id} está ${formatStatus(e.status)} en ${e.destination} desde el ${formatDate(e.delivery_date)}.`
      : `El envío ${e.id} está ${formatStatus(e.status)}, con destino a ${e.destination} y entrega estimada para el ${formatDate(e.estimated_date)}.`,
    `Envío: ${e.id}`,
    ...(all ? [`Cliente: ${e.customer_name} (${e.customer_id})`] : []),
    `Estado: ${formatStatus(e.status)}`,
    `Origen: ${e.origin}`,
    `Destino: ${e.destination}`,
    `Fecha de registro: ${formatDate(e.registration_date)}`,
    `Fecha estimada de entrega: ${formatDate(e.estimated_date)}`,
    `Fecha de entrega: ${e.delivery_date ? formatDate(e.delivery_date) : "todavía no se entrega"}`,
    `Valor declarado: ${formatMoney(e.declared_value_cents)}`,
    `Daño registrado: ${e.damaged ? "sí" : "no"}`,
    `Destinatario: ${e.recipient_name}`,
    `Teléfono del destinatario: ${ownPhone ? e.recipient_phone : maskPhone(e.recipient_phone)}`,
    `Dirección del destinatario: ${ownAddress ? e.recipient_address : maskAddress(e.recipient_address)}`,
  ].join("\n");
}
