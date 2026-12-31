// La base "kora_evaluations": la usan las evals y "pnpm tools:test", que crean y cambian datos.
import { EVALS_DATABASE, DEMO_DATABASE } from "./use-evals-database.ts";
import pg from "pg";
import { config } from "@kora/common/config";
import { db, connection, inTransaction } from "./connection.ts";
import { createDatabaseIfMissing, createTables, resetData } from "./tables.ts";

// Un número cualquiera, igual para todos: PostgreSQL solo se lo presta a un proceso a la vez.
const LOCK_ID = 7001;

// La del demo. Solo se usa para copiar los documentos y para guardar el resultado de las evaluaciones.
export const demoDb = new pg.Pool({ ...connection, database: DEMO_DATABASE });

let releaseLock = () => {};

// Deja "kora_evaluations" con sus tablas y los datos originales. El candado se suelta solo al cerrar el proceso.
export async function prepareEvalsDatabase(): Promise<void> {
  requireEvalsDatabase();
  await createDatabaseIfMissing();
  const client = await db.connect();
  const { rows } = await client.query<{ available: boolean }>("SELECT pg_try_advisory_lock($1) AS available", [LOCK_ID]);
  if (!rows[0]!.available) throw new Error(`Otra prueba está usando la base "${EVALS_DATABASE}". Espera a que termine.`);
  releaseLock = () => client.release(true);
  await inTransaction(createTables);
  await resetEvalsDatabase();
}

export async function resetEvalsDatabase(): Promise<void> {
  requireEvalsDatabase();
  await inTransaction(resetData);
}

// Copia los documentos ya cargados en el demo, con sus vectores, para no calcularlos otra vez.
export async function copyDemoDocuments(): Promise<void> {
  requireEvalsDatabase();
  const { rows } = await demoDb.query<{ points: string }>("SELECT coalesce(json_agg(p), '[]')::text AS points FROM points p");
  await inTransaction(async (client) => {
    await client.query("DELETE FROM points");
    await client.query("INSERT INTO points SELECT * FROM json_populate_recordset(NULL::points, $1)", [rows[0]!.points]);
  });
}

export async function closeDatabases(): Promise<void> {
  releaseLock();
  await Promise.all([db.end(), demoDb.end()]);
}

// Estas funciones borran datos: nunca deben correr en la base del demo.
function requireEvalsDatabase(): void {
  if (config.DB_NAME !== EVALS_DATABASE) {
    throw new Error(`Esto solo puede usar la base "${EVALS_DATABASE}". Importa use-evals-database.ts antes que nada.`);
  }
}
