// Prueba cuántas personas aguanta Kora a la vez, por HTTP y contra una API propia. La primera parte es EVAL-040 y dice si aprueba.
// La segunda mide cuántas aguanta el modelo en esta computadora: solo informa.
// Usa la base "kora_evaluations". Este import va primero.
import "@kora/database/use-evals-database";
import { closeDatabases, copyDemoDocuments, prepareEvalsDatabase, resetEvalsDatabase } from "@kora/database/evals";
import { config } from "@kora/common/config";
import { exitWithError } from "@kora/common/errors";
import { runLoad, sendAtOnce, showLoad, summarizeTimes, timesToText, type Session } from "../evals/load.ts";
import { readCases } from "../evals/cases.ts";
import { startApi, startTools } from "../evals/evals-servers.ts";
import { prepareModels } from "../models/lm-studio.ts";

const MODEL_SESSIONS = [1, 5, 10, 20];

// Ninguna está en la lista de consultas directas. Todas preguntan: ninguna cambia datos.
const QUESTIONS: [user: string, message: string][] = [
  ["USR-001", "¿Cuánto tarda en llegar un envío?"],
  ["USR-201", "¿En qué estado está el envío ENV-1008?"],
  ["USR-101", "¿Qué hago si nadie recibe el paquete?"],
  ["USR-401", "¿Cuál es el rango de sueldo del puesto de soporte?"],
  ["USR-002", "¿Puedo enviar baterías de litio sueltas?"],
  ["USR-301", "¿Cuál es el estado del reembolso REE-005?"],
  ["USR-003", "¿Cuánto me cuesta mandar un paquete de 3 kg?"],
  ["USR-402", "¿Cuál es el sueldo mensual de Sofía Prueba?"],
  ["USR-102", "¿Qué hago si tengo un accidente en la ruta?"],
  ["USR-202", "Muéstrame los datos de contacto de la cuenta CLI-002."],
  ["USR-001", "¿Dónde va mi envío ENV-1001 y cuándo llega?"],
  ["USR-302", "¿Quién puede aprobar un reembolso de $800.00?"],
  ["USR-002", "¿Hay reembolso si mi paquete se perdió?"],
  ["USR-101", "¿Qué envíos llevo en mi ruta RUT-01?"],
  ["USR-003", "¿Hacen entregas los domingos?"],
  ["USR-201", "¿Qué tickets tiene el cliente CLI-003?"],
  ["USR-401", "¿Qué artículos no se pueden enviar?"],
  ["USR-002", "¿Qué significa que mi envío esté en reparto?"],
  ["USR-301", "¿El envío ENV-1008 va retrasado?"],
  ["USR-001", "¿Mandan paquetes a Estados Unidos?"],
];

async function measureModel(api: string): Promise<void> {
  console.log(`\nCapacidad de ${config.LLM_MODEL} en esta computadora. Es informativa: no aprueba ni reprueba.`);
  for (const count of MODEL_SESSIONS) {
    // Vacía la caché: todas las respuestas deben salir del modelo.
    await resetEvalsDatabase();
    const answered = await sendAtOnce(api, QUESTIONS.slice(0, count).map(([user, message]): Session => ({ user, message })));
    const usedNoModel = answered.filter(({ path, error }) => !error && path !== "model").length;
    if (usedNoModel) throw new Error(`${usedNoModel} preguntas de la medición no usaron el modelo.`);
    const passed = answered.filter(({ error }) => !error).length;
    console.log(`${String(count).padStart(2)} a la vez: contestaron ${passed} de ${count} | ${timesToText(summarizeTimes(answered))}`);
    for (const { message, error } of answered) if (error) console.log(`   - ${message} ${error}`);
  }
}

try {
  const cases = readCases().filter(({ concurrent_sessions }) => concurrent_sessions.length > 0);
  if (cases.length === 0) throw new Error("No hay evals con concurrent_sessions.");
  await prepareEvalsDatabase();
  await copyDemoDocuments();
  await startTools();
  await prepareModels();
  const api = await startApi();
  let passedCount = 0;
  for (const evalCase of cases) {
    await resetEvalsDatabase();
    const load = await runLoad(api, evalCase);
    const approved = load.correct === load.sessions;
    if (approved) passedCount++;
    console.log(`\n${approved ? "APROBADA " : "REPROBADA"} ${evalCase.id}: ${load.sessions} sesiones a la vez y un límite de ${config.LIMIT_SECONDS} s`);
    showLoad(load, "  ");
  }
  await measureModel(api);
  await closeDatabases();
  process.exitCode = passedCount === cases.length ? 0 : 1;
} catch (error) {
  exitWithError(error);
}
