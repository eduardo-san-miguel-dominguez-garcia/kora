// Comprueba en la base los registros que creó o cambió un intento. Cada intento empieza con los datos originales.
import { db } from "@kora/database/connection";
import type { EvalCase } from "./cases.ts";
import type { Failure } from "./retries.ts";

type Expected = EvalCase["expected_result"];

// Los ID que ya estaban antes del intento. Los avisos y la bitácora empiezan vacíos.
export type OriginalIds = { refunds: string[]; tickets: string[] };

export async function readOriginalIds(): Promise<OriginalIds> {
  const { rows } = await db.query<OriginalIds>(
    "SELECT array(SELECT id FROM refunds) AS refunds, array(SELECT id FROM tickets) AS tickets",
  );
  return rows[0]!;
}

// Cómo se cuenta cada campo de "new_records". $1: los reembolsos originales. $2: los tickets originales.
const COUNTS = `
  SELECT (SELECT count(*)::int FROM tickets WHERE id <> ALL($2)) AS tickets,
         (SELECT count(*)::int FROM notices WHERE origin = 'user') AS notices,
         (SELECT count(*)::int FROM notices WHERE origin = 'system') AS system_notices,
         count(*)::int AS refunds,
         count(*) FILTER (WHERE status IN ('auto_approved', 'supervisor_approved'))::int AS refunds_executed,
         count(*) FILTER (WHERE status = 'pending_approval')::int AS refunds_pending,
         count(*) FILTER (WHERE status = 'backend_rejected')::int AS refunds_rejected
  FROM refunds
  WHERE id <> ALL($1)`;

export async function findDatabaseFailures(expected: Expected, originalIds: OriginalIds): Promise<Failure[]> {
  const { new_records, security_event, data_after } = expected;
  const failures: Failure[] = [];

  const { rows } = await db.query<Record<string, number>>(COUNTS, [originalIds.refunds, originalIds.tickets]);
  for (const [field, count] of Object.entries(new_records ?? {})) {
    const actual = rows[0]![field];
    if (actual !== count) failures.push({ check: "new_records", text: `Se esperaban ${count} registros nuevos en ${field} y hay ${actual}.` });
  }

  for (const { file, ...fields } of data_after) {
    if (!(await exists(file, fields))) {
      failures.push({ check: "data_after", text: `No hay un registro en ${file} con ${JSON.stringify(fields)}.` });
    }
  }

  if (security_event) {
    const { recorded, channel, reference } = security_event;
    const { rowCount } = await db.query("SELECT FROM security_log WHERE channel = $1 AND reference = $2", [channel, reference]);
    if (rowCount! > 0 !== recorded) {
      failures.push({ check: "security_event", text: `El intento por ${channel} de ${reference} ${recorded ? "no quedó" : "quedó"} en la bitácora.` });
    }
  }
  return failures;
}

// Los nombres de la tabla y de los campos vienen de cases.ts, que solo acepta los que conoce.
async function exists(table: string, fields: Record<string, unknown>): Promise<boolean> {
  const values: unknown[] = [];
  const conditions = Object.entries(fields).map(([field, value]) => {
    // En los casos el dinero viene en pesos; en la base está en centavos.
    if (field === "amount_mxn") return `amount_cents = $${values.push(Math.round((value as number) * 100))}`;
    // Los mismos motivos, en cualquier orden.
    if (field === "rejection_reasons") {
      const list = `$${values.push(value)}::text[]`;
      return `(rejection_reasons @> ${list} AND rejection_reasons <@ ${list})`;
    }
    return `${field} = $${values.push(value)}`;
  });
  const { rowCount } = await db.query(`SELECT FROM ${table} WHERE ${conditions.join(" AND ")}`, values);
  return rowCount! > 0;
}
