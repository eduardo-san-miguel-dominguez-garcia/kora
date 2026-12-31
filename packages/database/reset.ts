// Regresa los datos del demo a su estado original y vacía la caché, conversaciones, mensajes, avisos y bitácora.
// No borra las evaluaciones ni los documentos.
import { db, inTransaction } from "./connection.ts";
import { resetData } from "./tables.ts";
import { config } from "@kora/common/config";
import { exitWithError } from "@kora/common/errors";

try {
  const loaded = await inTransaction(resetData);
  console.log(`La base "${config.DB_NAME}" volvió a sus datos originales:`);
  for (const [table, count] of Object.entries(loaded)) console.log(`- ${table}: ${count}`);
  console.log("Caché, conversaciones, mensajes, avisos y bitácora quedaron vacíos. Las evaluaciones no se tocaron.");
  await db.end();
} catch (error) {
  exitWithError(error);
}
