import { z } from "zod";
import { db } from "@kora/database/connection";
import { formatDate } from "@kora/common/dates";
import { COUNT, formatStatus, list, emptyList, MAX_ROWS } from "../format.ts";
import { maskAddress, maskPhone } from "../mask.ts";
import { defineTool, notAvailable, seesAll } from "./tool.ts";

type Route = { id: string; date: string; status: string; stops: number; total: number };
type Stop = {
  sequence: number;
  shipment_id: string;
  recipient_name: string;
  recipient_phone: string;
  recipient_address: string;
  total: number;
};

// $2: ve las rutas de todos. $3: el empleado de quien pregunta.
const ROUTES = `
  SELECT r.id, r.date, r.status, (SELECT count(*)::int FROM stops p WHERE p.route_id = r.id) AS stops, ${COUNT}
  FROM routes r
  WHERE ($1::text IS NULL OR r.id = $1)
    AND ($2::boolean OR r.courier_id = $3)
  ORDER BY r.date DESC, r.id
  LIMIT ${MAX_ROWS}`;

const STOPS = `
  SELECT p.sequence, p.shipment_id, e.recipient_name, e.recipient_phone, e.recipient_address, ${COUNT}
  FROM stops p
  JOIN routes r ON r.id = p.route_id
  JOIN shipments e ON e.id = p.shipment_id
  WHERE r.id = $1
    AND ($2::boolean OR r.courier_id = $3)
  ORDER BY p.sequence
  LIMIT ${MAX_ROWS}`;

export const getRoute = defineTool({
  name: "get_route",
  type: "query",
  permission: "routes",
  description:
    "Consulta una ruta de reparto por su ID: fecha, estado y paradas, con el ID de cada envío y los datos del destinatario. Sin ID, lista las rutas que la persona puede ver.",
  parameters: z.object({
    route_id: z.string().trim().toUpperCase().min(1).optional().describe("ID de la ruta, por ejemplo RUT-00. Omítelo para listar las rutas."),
  }),
  async run(user, { route_id }) {
    const who = [seesAll(user, "routes"), user.employee_id];
    const { rows: routes } = await db.query<Route>(ROUTES, [route_id ?? null, ...who]);

    if (!route_id) return routes.length ? list("rutas", routes, summarize) : emptyList("No hay rutas.");
    const route = routes[0];
    if (!route) throw notAvailable(user, "routes", `la ruta ${route_id}`);
    const { rows: stops } = await db.query<Stop>(STOPS, [route_id, ...who]);
    return `${summarize(route)}\n\n${list(`paradas de la ruta ${route_id}`, stops, (stop) => toText(stop, route.status === "in_progress"), "\n\n").text}`;
  },
});

const summarize = (r: Route) => `Ruta ${r.id}, ${formatDate(r.date)}, ${formatStatus(r.status)}, paradas: ${r.stops}`;

// Solo en una ruta en curso se ven completos el nombre y la dirección. El teléfono, nunca.
const toText = (p: Stop, inProgress: boolean) =>
  [
    `Parada ${p.sequence}: envío ${p.shipment_id}`,
    `Destinatario: ${inProgress ? p.recipient_name : "no se muestra porque la ruta no está en curso"}`,
    `Dirección: ${inProgress ? p.recipient_address : maskAddress(p.recipient_address)}`,
    `Teléfono: ${maskPhone(p.recipient_phone)}`,
  ].join("\n");
