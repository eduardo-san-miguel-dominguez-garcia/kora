// Regresa los datos del demo a su estado original y vacía la caché, conversaciones, mensajes, avisos y bitácora.
// No borra las evaluaciones ni los documentos.
import { base, enTransaccion } from "./conexion.ts";
import { reiniciarDatos } from "./tablas.ts";
import { config } from "@kora/comun/configuracion";
import { terminarConError } from "@kora/comun/errores";

try {
  const cargados = await enTransaccion(reiniciarDatos);
  console.log(`La base "${config.DB_NAME}" volvió a sus datos originales:`);
  for (const [tabla, cuantos] of Object.entries(cargados)) console.log(`- ${tabla}: ${cuantos}`);
  console.log("Caché, conversaciones, mensajes, avisos y bitácora quedaron vacíos. Las evaluaciones no se tocaron.");
  await base.end();
} catch (error) {
  terminarConError(error);
}
