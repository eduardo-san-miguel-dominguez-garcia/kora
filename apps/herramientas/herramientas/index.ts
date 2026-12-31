// Todas las herramientas, y la revisión de permisos que se hace cada vez que se usa una.
import type { Usuario } from "@kora/base-de-datos/usuarios";
import type { Lista } from "../formato.ts";
import { abrirTicket } from "./abrir-ticket.ts";
import { avisarEquipo } from "./avisar-equipo.ts";
import { consultarCliente } from "./consultar-cliente.ts";
import { consultarNomina } from "./consultar-nomina.ts";
import { consultarReembolsos } from "./consultar-reembolsos.ts";
import { consultarRuta } from "./consultar-ruta.ts";
import { consultarTickets } from "./consultar-tickets.ts";
import { Rechazo, tienePermiso, type Herramienta, type ResultadoDeAccion } from "./herramienta.ts";
import { revisarIds } from "./ids.ts";
import { pasarConPersona } from "./pasar-con-persona.ts";
import { rastrearEnvio } from "./rastrear-envio.ts";
import { aprobarReembolso, rechazarReembolso } from "./resolver-reembolso.ts";
import { solicitarReembolso } from "./solicitar-reembolso.ts";

export const HERRAMIENTAS: Herramienta[] = [
  rastrearEnvio,
  consultarCliente,
  consultarRuta,
  consultarNomina,
  consultarReembolsos,
  consultarTickets,
  solicitarReembolso,
  aprobarReembolso,
  rechazarReembolso,
  abrirTicket,
  avisarEquipo,
  pasarConPersona,
];

export const herramientasDe = (usuario: Usuario) => HERRAMIENTAS.filter(({ permiso }) => tienePermiso(usuario, permiso));

export async function ejecutar(herramienta: Herramienta, usuario: Usuario, parametros: Record<string, unknown>): Promise<string | Lista | ResultadoDeAccion> {
  if (!tienePermiso(usuario, herramienta.permiso)) throw new Rechazo("Tu rol no tiene permiso para usar esta herramienta.");
  revisarIds(herramienta, parametros);
  return herramienta.usar(usuario, parametros);
}
