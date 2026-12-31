// Arranca la API de Kora. Con --demo exige que las evals estén aprobadas. Con --evals usa otro puerto, para las pruebas de carga.
import express from "express";
import { prompt } from "../agent/prompt.ts";
import { db } from "@kora/database/connection";
import { config } from "@kora/common/config";
import { exitWithError, errorText } from "@kora/common/errors";
import { requireCurrentDocuments } from "../knowledge/read-documents.ts";
import { waitForTools } from "../tools/client.ts";
import { prepareModels } from "../models/lm-studio.ts";
import { isApproved } from "../evals/approval.ts";
import { handleErrors, router } from "./routes.ts";

const PORT = process.argv.includes("--evals") ? 4004 : 4000;
const isDemo = process.argv.includes("--demo");

const app = express();
app.use(express.json());
app.use(router);
app.use(handleErrors);

try {
  // Falla al arrancar, y no en el primer mensaje, si la base no está lista.
  await db.query("SELECT messages.user_id, invalid_citations, tools, empty_retries, attack_detected, added_sections, conversation_id, largest_request, path FROM messages, cache, inbound_emails, notices, security_log LIMIT 1").catch((error) => {
    throw new Error(`La base "${config.DB_NAME}" no está lista (${errorText(error)}). ¿Ya corriste "pnpm db:create"?`);
  });
  await requireCurrentDocuments();
  await prepareModels();
  await waitForTools(15);
  if (isDemo && !(await isApproved())) {
    throw new Error(
      `El prompt ${prompt.version} con ${config.LLM_MODEL} no tiene aprobadas las evals. Corre "pnpm evals" primero.`,
    );
  }
  // Solo escucha en esta computadora: los usuarios son simulados y no hay login.
  app.listen(PORT, "127.0.0.1", (error) => {
    if (error) exitWithError(new Error(`No se pudo usar el puerto ${PORT} (${error.message}). Está ocupado o Windows lo reservó.`));
    console.log(`Kora ${isDemo ? "(demo)" : "(desarrollo)"} en http://127.0.0.1:${PORT}`);
    console.log(`Modelo: ${config.LLM_MODEL} | Prompt: ${prompt.version}`);
  });
} catch (error) {
  exitWithError(error);
}
