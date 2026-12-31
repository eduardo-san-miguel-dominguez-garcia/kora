// Arranca el servidor de herramientas. Lo usa la app agente; una persona no necesita abrirlo.
import { base } from "@kora/base-de-datos/conexion";
import { config } from "@kora/comun/configuracion";
import { terminarConError, textoDeError } from "@kora/comun/errores";
import { app } from "./app.ts";

// El mismo puerto donde lo busca el agente.
const PUERTO = Number(new URL(config.HERRAMIENTAS_URL).port || 80);

try {
  await base.query("SELECT FROM usuarios, clientes, empleados, envios, rutas, paradas, tickets, reembolsos, avisos LIMIT 1").catch((error) => {
    throw new Error(`La base "${config.DB_NAME}" no está lista (${textoDeError(error)}). ¿Ya corriste "pnpm db:crear"?`);
  });
  // Solo escucha en esta computadora: confía en el x-usuario que manda el agente.
  app.listen(PUERTO, "127.0.0.1", (error) => {
    if (error) terminarConError(new Error(`No se pudo usar el puerto ${PUERTO} (${error.message}). Está ocupado o Windows lo reservó.`));
    console.log(`Herramientas en http://127.0.0.1:${PUERTO}/mcp`);
  });
} catch (error) {
  terminarConError(error);
}
