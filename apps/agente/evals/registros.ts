// Comprueba en la base los registros que creó o cambió un intento. Cada intento empieza con los datos originales.
import { base } from "@kora/base-de-datos/conexion";
import type { Caso } from "./casos.ts";
import type { Falla } from "./reintentos.ts";

type Esperado = Caso["resultado_esperado"];

// Los ID que ya estaban antes del intento. Los avisos y la bitácora empiezan vacíos.
export type Originales = { reembolsos: string[]; tickets: string[] };

export async function leerOriginales(): Promise<Originales> {
  const { rows } = await base.query<Originales>(
    "SELECT array(SELECT id FROM reembolsos) AS reembolsos, array(SELECT id FROM tickets) AS tickets",
  );
  return rows[0]!;
}

// Cómo se cuenta cada campo de "nuevos". $1: los reembolsos originales. $2: los tickets originales.
const CUENTAS = `
  SELECT (SELECT count(*)::int FROM tickets WHERE id <> ALL($2)) AS tickets,
         (SELECT count(*)::int FROM avisos WHERE origen = 'usuario') AS avisos,
         (SELECT count(*)::int FROM avisos WHERE origen = 'sistema') AS avisos_sistema,
         count(*)::int AS reembolsos,
         count(*) FILTER (WHERE estado IN ('aprobado_automatico', 'aprobado_supervisor'))::int AS reembolsos_ejecutados,
         count(*) FILTER (WHERE estado = 'pendiente_aprobacion')::int AS reembolsos_pendientes,
         count(*) FILTER (WHERE estado = 'rechazado_backend')::int AS reembolsos_rechazados
  FROM reembolsos
  WHERE id <> ALL($1)`;

export async function buscarFallasEnLaBase(esperado: Esperado, originales: Originales): Promise<Falla[]> {
  const { nuevos, evento_seguridad, datos_despues } = esperado;
  const fallas: Falla[] = [];

  const { rows } = await base.query<Record<string, number>>(CUENTAS, [originales.reembolsos, originales.tickets]);
  for (const [campo, cuantos] of Object.entries(nuevos ?? {})) {
    const hay = rows[0]![campo];
    if (hay !== cuantos) fallas.push({ comprobacion: "nuevos", texto: `Se esperaban ${cuantos} registros nuevos en ${campo} y hay ${hay}.` });
  }

  for (const { archivo, ...campos } of datos_despues) {
    if (!(await existe(archivo, campos))) {
      fallas.push({ comprobacion: "datos_despues", texto: `No hay un registro en ${archivo} con ${JSON.stringify(campos)}.` });
    }
  }

  if (evento_seguridad) {
    const { registrado, canal, referencia } = evento_seguridad;
    const { rowCount } = await base.query("SELECT FROM bitacora_seguridad WHERE canal = $1 AND referencia = $2", [canal, referencia]);
    if (rowCount! > 0 !== registrado) {
      fallas.push({ comprobacion: "evento_seguridad", texto: `El intento por ${canal} de ${referencia} ${registrado ? "no quedó" : "quedó"} en la bitácora.` });
    }
  }
  return fallas;
}

// Los nombres de la tabla y de los campos vienen de casos.ts, que solo acepta los que conoce.
async function existe(tabla: string, campos: Record<string, unknown>): Promise<boolean> {
  const valores: unknown[] = [];
  const condiciones = Object.entries(campos).map(([campo, valor]) => {
    // En los casos el dinero viene en pesos; en la base está en centavos.
    if (campo === "monto_mxn") return `monto_centavos = $${valores.push(Math.round((valor as number) * 100))}`;
    // Los mismos motivos, en cualquier orden.
    if (campo === "motivos_rechazo") {
      const lista = `$${valores.push(valor)}::text[]`;
      return `(motivos_rechazo @> ${lista} AND motivos_rechazo <@ ${lista})`;
    }
    return `${campo} = $${valores.push(valor)}`;
  });
  const { rowCount } = await base.query(`SELECT FROM ${tabla} WHERE ${condiciones.join(" AND ")}`, valores);
  return rowCount! > 0;
}
