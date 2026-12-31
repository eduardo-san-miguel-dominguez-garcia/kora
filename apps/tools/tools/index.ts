// Todas las herramientas, y la revisión de permisos que se hace cada vez que se usa una.
import type { User } from "@kora/database/users";
import type { ListResult } from "../format.ts";
import { openTicket } from "./open-ticket.ts";
import { notifyTeam } from "./notify-team.ts";
import { getCustomer } from "./get-customer.ts";
import { getPayroll } from "./get-payroll.ts";
import { getRefunds } from "./get-refunds.ts";
import { getRoute } from "./get-route.ts";
import { getTickets } from "./get-tickets.ts";
import { Rejection, hasPermission, type Tool, type ActionResult } from "./tool.ts";
import { checkIds } from "./ids.ts";
import { handOffToPerson } from "./hand-off-to-person.ts";
import { trackShipment } from "./track-shipment.ts";
import { approveRefund, rejectRefund } from "./resolve-refund.ts";
import { requestRefund } from "./request-refund.ts";

export const TOOLS: Tool[] = [
  trackShipment,
  getCustomer,
  getRoute,
  getPayroll,
  getRefunds,
  getTickets,
  requestRefund,
  approveRefund,
  rejectRefund,
  openTicket,
  notifyTeam,
  handOffToPerson,
];

export const toolsFor = (user: User) => TOOLS.filter(({ permission }) => hasPermission(user, permission));

export async function execute(tool: Tool, user: User, parameters: Record<string, unknown>): Promise<string | ListResult | ActionResult> {
  if (!hasPermission(user, tool.permission)) throw new Rejection("Tu rol no tiene permiso para usar esta herramienta.");
  checkIds(tool, parameters);
  return tool.run(user, parameters);
}
