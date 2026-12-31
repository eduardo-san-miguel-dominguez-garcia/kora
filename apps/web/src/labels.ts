// Cómo se le dice en pantalla a cada cosa que llega de la API.
import type { Role } from "@kora/permissions";
import type { Action, Source } from "./api.ts";

export const ROLES: Record<Role, string> = { customer: "Cliente", courier: "Repartidor", support: "Soporte", supervisor: "Supervisor", hr: "Recursos Humanos" };

const TOOLS: Record<string, string> = {
  track_shipment: "Consultó envíos",
  get_customer: "Consultó datos de un cliente",
  get_route: "Consultó rutas",
  get_payroll: "Consultó la nómina",
  get_refunds: "Consultó reembolsos",
  get_tickets: "Consultó tickets",
  open_ticket: "Abrir un ticket",
  request_refund: "Solicitar un reembolso",
  approve_refund: "Aprobar un reembolso",
  reject_refund: "Rechazar un reembolso",
  notify_team: "Avisar al equipo",
  hand_off_to_person: "Pasar con una persona",
};
export const toolLabel = (tool: string) => TOOLS[tool] ?? tool;

export const STATUSES: Record<Action["status"], string> = { approved: "Aprobada", pending: "Pendiente", rejected: "Rechazada", done: "Hecha", not_done: "No se hizo" };

// Si cambió algún dato. Una solicitud rechazada queda guardada, pero no hizo lo que la persona pidió.
export const wasDone = ({ status }: Action) => status !== "rejected" && status !== "not_done";

export const seconds = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

// "2026-12-28" -> "28 dic 2026". A mediodía, para que ninguna zona horaria la mueva de día.
export const formatShortDate = (date: string) => new Intl.DateTimeFormat("es-MX", { dateStyle: "medium" }).format(new Date(`${date}T12:00:00`));

// Prepara la respuesta de Kora para mostrarla: las citas con el nombre del documento y los ID con tipografía de guía.
export function formatResponse(text: string, sources: Source[]): string {
  const withNames = text.replace(/\b([A-Z]{3}-[A-Z]{3})(?=,?\s+secci)/g, (id) => sources.find(({ document }) => document === id)?.title ?? id);
  return withNames.replace(/(?<![`\w-])(?:ENV|TIC|REE|CLI|RUT|EMP|USR)-\d+(?![`\w])/g, "`$&`");
}
