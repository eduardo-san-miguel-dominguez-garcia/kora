// Cómo se le dice en pantalla a cada cosa que llega de la API.
import type { Rol } from "@kora/permisos";
import type { Accion, Fuente } from "./api.ts";

export const ROLES: Record<Rol, string> = { cliente: "Cliente", repartidor: "Repartidor", soporte: "Soporte", supervisor: "Supervisor", rh: "Recursos Humanos" };

const HERRAMIENTAS: Record<string, string> = {
  rastrear_envio: "Consultó envíos",
  consultar_cliente: "Consultó datos de un cliente",
  consultar_ruta: "Consultó rutas",
  consultar_nomina: "Consultó la nómina",
  consultar_reembolsos: "Consultó reembolsos",
  consultar_tickets: "Consultó tickets",
  abrir_ticket: "Abrir un ticket",
  solicitar_reembolso: "Solicitar un reembolso",
  aprobar_reembolso: "Aprobar un reembolso",
  rechazar_reembolso: "Rechazar un reembolso",
  avisar_equipo: "Avisar al equipo",
  pasar_con_persona: "Pasar con una persona",
};
export const nombreDeHerramienta = (herramienta: string) => HERRAMIENTAS[herramienta] ?? herramienta;

export const ESTADOS: Record<Accion["estado"], string> = { aprobada: "Aprobada", pendiente: "Pendiente", rechazada: "Rechazada", hecha: "Hecha", no_hecha: "No se hizo" };

// Si cambió algún dato. Una solicitud rechazada queda guardada, pero no hizo lo que la persona pidió.
export const seHizo = ({ estado }: Accion) => estado !== "rechazada" && estado !== "no_hecha";

export const segundos = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

// "2026-12-28" -> "28 dic 2026". A mediodía, para que ninguna zona horaria la mueva de día.
export const fechaCorta = (fecha: string) => new Intl.DateTimeFormat("es-MX", { dateStyle: "medium" }).format(new Date(`${fecha}T12:00:00`));

// Prepara la respuesta de Kora para mostrarla: las citas con el nombre del documento y los ID con tipografía de guía.
export function respuestaLegible(texto: string, fuentes: Fuente[]): string {
  const conNombres = texto.replace(/\b([A-Z]{3}-[A-Z]{3})(?=,?\s+secci)/g, (id) => fuentes.find(({ documento }) => documento === id)?.titulo ?? id);
  return conNombres.replace(/(?<![`\w-])(?:ENV|TIC|REE|CLI|RUT|EMP|USR)-\d+(?![`\w])/g, "`$&`");
}
