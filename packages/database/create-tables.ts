// Crea la base y sus tablas si no existen, y carga los datos ficticios de packages/database/data/.
// Se puede ejecutar varias veces: no borra registros.
import { loadData } from "./load-data.ts";
import { db, inTransaction } from "./connection.ts";
import { createDatabaseIfMissing, createTables } from "./tables.ts";
import { exitWithError } from "@kora/common/errors";

try {
  await createDatabaseIfMissing();
  const loaded = await inTransaction(async (client) => {
    await createTables(client);
    return loadData(client);
  });
  console.log("Tablas listas. Datos cargados:");
  for (const [table, count] of Object.entries(loaded)) console.log(`- ${table}: ${count}`);
  await db.end();
} catch (error) {
  exitWithError(error);
}
