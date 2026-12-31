// Arranca el servidor de herramientas. Lo usa la app agente; una persona no necesita abrirlo.
import { db } from "@kora/database/connection";
import { config } from "@kora/common/config";
import { exitWithError, errorText } from "@kora/common/errors";
import { app } from "./app.ts";

// El mismo puerto donde lo busca el agente.
const PORT = Number(new URL(config.TOOLS_URL).port || 80);

try {
  await db.query("SELECT FROM users, customers, employees, shipments, routes, stops, tickets, refunds, notices LIMIT 1").catch((error) => {
    throw new Error(`La base "${config.DB_NAME}" no está lista (${errorText(error)}). ¿Ya corriste "pnpm db:create"?`);
  });
  // Solo escucha en esta computadora: confía en el x-user-id que manda el agente.
  app.listen(PORT, "127.0.0.1", (error) => {
    if (error) exitWithError(new Error(`No se pudo usar el puerto ${PORT} (${error.message}). Está ocupado o Windows lo reservó.`));
    console.log(`Herramientas en http://127.0.0.1:${PORT}/mcp`);
  });
} catch (error) {
  exitWithError(error);
}
