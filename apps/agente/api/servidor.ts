// Arranca la API de Kora. Con --demo exige que las evals estén aprobadas. Con --evals usa otro puerto, para las pruebas de carga.
import express from "express";
import { prompt } from "../agente/prompt.ts";
import { base } from "@kora/base-de-datos/conexion";
import { config } from "@kora/comun/configuracion";
import { terminarConError, textoDeError } from "@kora/comun/errores";
import { exigirDocumentosAlDia } from "../conocimiento/leer-documentos.ts";
import { esperarHerramientas } from "../herramientas/cliente.ts";
import { prepararModelos } from "../modelos/lm-studio.ts";
import { estaAprobada } from "../evals/aprobacion.ts";
import { manejarErrores, rutas } from "./rutas.ts";

const PUERTO = process.argv.includes("--evals") ? 4004 : 4000;
const esDemo = process.argv.includes("--demo");

const app = express();
app.use(express.json());
app.use(rutas);
app.use(manejarErrores);

try {
  // Falla al arrancar, y no en el primer mensaje, si la base no está lista.
  await base.query("SELECT usuario_id, citas_invalidas, herramientas, reintentos_por_vacia, ataque_detectado, secciones_agregadas, conversacion_id, peticion_mas_grande, camino FROM mensajes, cache, correos_entrantes, avisos, bitacora_seguridad LIMIT 1").catch((error) => {
    throw new Error(`La base "${config.DB_NAME}" no está lista (${textoDeError(error)}). ¿Ya corriste "pnpm db:crear"?`);
  });
  await exigirDocumentosAlDia();
  await prepararModelos();
  await esperarHerramientas(15);
  if (esDemo && !(await estaAprobada())) {
    throw new Error(
      `El prompt ${prompt.version} con ${config.LLM_MODEL} no tiene aprobadas las evals. Corre "pnpm evals" primero.`,
    );
  }
  // Solo escucha en esta computadora: los usuarios son simulados y no hay login.
  app.listen(PUERTO, "127.0.0.1", (error) => {
    if (error) terminarConError(new Error(`No se pudo usar el puerto ${PUERTO} (${error.message}). Está ocupado o Windows lo reservó.`));
    console.log(`Kora ${esDemo ? "(demo)" : "(desarrollo)"} en http://127.0.0.1:${PUERTO}`);
    console.log(`Modelo: ${config.LLM_MODEL} | Prompt: ${prompt.version}`);
  });
} catch (error) {
  terminarConError(error);
}
