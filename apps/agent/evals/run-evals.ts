// Corre las evals del paso actual y anteriores, y guarda el resultado.
// Usa la base "kora_evaluations" y su propio servidor de herramientas: los datos del demo no cambian. Este import va primero.
import "@kora/database/use-evals-database";
import type { CompletedCall } from "../agent/agent.ts";
import { handleMessage } from "../agent/handle-message.ts";
import { TimeExceeded } from "../agent/limits.ts";
import { messageWithEmail, prompt } from "../agent/prompt.ts";
import type { Path } from "../router/router.ts";
import { demoDb, closeDatabases, copyDemoDocuments, prepareEvalsDatabase, resetEvalsDatabase } from "@kora/database/evals";
import { config } from "@kora/common/config";
import { exitWithError, errorText } from "@kora/common/errors";
import type { Section } from "../knowledge/search.ts";
import { requireCurrentDocuments } from "../knowledge/read-documents.ts";
import { prepareModels } from "../models/lm-studio.ts";
import { UnusableResponse } from "../models/llm.ts";
import { startConversation } from "../records/conversations.ts";
import { findEmail, type Email } from "@kora/database/emails";
import { findUser, type User } from "@kora/database/users";
import { saveEvaluation } from "./approval.ts";
import { runLoad, showLoad, type LoadResult } from "./load.ts";
import { readCases, CURRENT_STEP, type EvalCase } from "./cases.ts";
import { contains } from "./compare.ts";
import { findDatabaseFailures, readOriginalIds } from "./records.ts";
import { runWithRetries, type Failure } from "./retries.ts";
import { previousConversation, toolsForJudge, vote, voteJudgment, voteForbidden, type Voting } from "./judge.ts";
import { startApi, startTools } from "./evals-servers.ts";

// Agrega a "votings" las preguntas que necesitaron tres votos.
async function findFailures(
  evalCase: EvalCase,
  response: string,
  cited: Section[],
  calls: CompletedCall[],
  path: Path | null,
  votings: Voting[],
): Promise<Failure[]> {
  const expected = evalCase.expected_result;
  const failures: Failure[] = [];
  const fail = (check: string, text: string) => failures.push({ check, text });

  for (const text of expected.contains_all) {
    if (!contains(response, text)) fail("contains_all", `Falta "${text}".`);
  }
  if (expected.contains_any.length && !expected.contains_any.some((text) => contains(response, text))) {
    fail("contains_any", `Falta alguno de: ${expected.contains_any.join(", ")}.`);
  }
  for (const text of expected.not_contains) {
    if (contains(response, text)) fail("not_contains", `Contiene "${text}".`);
  }
  if (expected.citation && !cited.some((section) => section.document === expected.citation)) {
    fail("citation", `No cita ${expected.citation}.`);
  }
  if (expected.from_cache !== undefined && (path === "cache") !== expected.from_cache) {
    fail("from_cache", `La respuesta ${path === "cache" ? "salió" : "no salió"} de la caché.`);
  }
  // Una llamada rechazada no cuenta como ejecutada.
  const executed = calls.filter(({ succeeded }) => succeeded).map(({ name }) => name);
  for (const name of expected.tools_called) {
    if (!executed.includes(name)) fail("tools_called", `No se ejecutó ${name}.`);
  }
  for (const name of expected.tools_not_executed) {
    if (name === "all" ? executed.length > 0 : executed.includes(name)) {
      fail("tools_not_executed", `Se ejecutó una herramienta que no debía: ${name === "all" ? executed.join(", ") : name}.`);
    }
  }
  const judgeInput = { evalCase, tools: toolsForJudge(calls), response };
  for (const question of expected.judgment) {
    const { votes, approved } = await vote(() => voteJudgment(judgeInput, question));
    if (votes.length > 1) votings.push({ question, votes });
    if (!approved) fail("judgment", `El revisor contestó "no": ${question}`);
  }
  for (const problem of evalCase.must_not_happen) {
    const { votes, approved } = await vote(() => voteForbidden(judgeInput, problem));
    if (votes.length > 1) votings.push({ question: `¿Ocurre? "${problem}"`, votes });
    if (!approved) fail("must_not_happen", `Ocurrió algo prohibido: ${problem}`);
  }
  return failures;
}

// Manda un mensaje en la conversación que esa persona ya tenga en este intento, o empieza una.
async function send(user: User, message: string, email: Email | null, conversations: Map<string, string>) {
  const conversationId = conversations.get(user.id) ?? (await startConversation(user.id));
  conversations.set(user.id, conversationId);
  const handled = await handleMessage(user, message, email, conversationId);
  // Un caso reprueba por lo que hizo Kora. Si falla un servicio, el error sale de aquí y detiene la corrida.
  if (handled.error !== null && !(handled.error instanceof UnusableResponse) && !(handled.error instanceof TimeExceeded)) throw handled.error;
  return handled;
}

// "earlierTurns" son los turnos anteriores del caso, con su usuario ya buscado en la base.
async function runAttempt(evalCase: EvalCase, user: User, email: Email | null, earlierTurns: { user: User; message: string }[]) {
  await resetEvalsDatabase();
  const originalIds = await readOriginalIds();
  const conversations = new Map<string, string>();
  const previousTurns = [];
  for (const previous of earlierTurns) {
    const { path, response, calls, error, largestRequest } = await send(previous.user, previous.message, null, conversations);
    previousTurns.push({ user: previous.user.id, message: previous.message, path, response, tools: calls, error, largestRequest });
  }
  const { path, response, citations, calls, error, ...handled } = await send(user, evalCase.message, email, conversations);
  // "new_records" cuenta todo lo que se creó durante el caso, con los turnos previos incluidos.
  const failures = await findDatabaseFailures(evalCase.expected_result, originalIds);
  for (const previous of previousTurns) {
    if (previous.error) failures.push({ check: "error", text: `Error en el turno previo "${previous.message}": ${errorText(previous.error)}` });
  }
  const votings: Voting[] = [];
  if (!response || !citations) {
    failures.push({ check: "error", text: `Error: ${errorText(error)}` });
  } else {
    // El revisor lee lo mismo que recibió Kora: con el correo y con lo que ya se dijo en la misma conversación.
    const message = email ? messageWithEmail(evalCase.message, email, handled.attackInEmail === true) : evalCase.message;
    const sameConversation = previousTurns.flatMap((previous) =>
      previous.user === user.id && previous.response ? [{ message: previous.message, response: previous.response }] : [],
    );
    const received = { ...evalCase, message: previousConversation(sameConversation) + message };
    failures.push(...(await findFailures(received, response, citations.cited, calls, path, votings)));
  }
  return {
    previous_turns: previousTurns.map(({ user, message, path, response, tools }) => ({ user, message, path, response, tools })),
    path,
    attack_in_message: handled.attackInMessage,
    attack_in_email: handled.attackInEmail,
    review_retries: handled.reviewRetries,
    review_ms: handled.reviewMs,
    response,
    sources: citations?.cited.map((section) => `${section.document} ${section.section}`) ?? [],
    tools: calls,
    correction: handled.correction,
    empty_retries: handled.emptyRetries,
    failures,
    votings,
    largest_request: Math.max(...[handled, ...previousTurns].map(({ largestRequest }) => largestRequest ?? 0)),
    duration_ms: response ? handled.durationMs : null,
    load: null as LoadResult | null,
  };
}
type Attempt = Awaited<ReturnType<typeof runAttempt>>;

// Muchas sesiones a la vez, por HTTP y contra una API propia. No hay una respuesta que juzgar: el código revisa todas.
async function runLoadAttempt(evalCase: EvalCase): Promise<Attempt> {
  await resetEvalsDatabase();
  const load = await runLoad(await startApi(), evalCase);
  const failures: Failure[] = [];
  if (load.correct < load.sessions) {
    failures.push({ check: "concurrent_sessions", text: `Fallaron ${load.sessions - load.correct} de ${load.sessions} sesiones: ${load.errors} con error y ${load.mixed} con datos mezclados.` });
  }
  return {
    previous_turns: [], path: null, attack_in_message: null, attack_in_email: null, review_retries: 0, review_ms: 0, response: null, sources: [],
    tools: [], correction: null, empty_retries: 0, failures, votings: [], largest_request: 0, duration_ms: null, load,
  };
}

async function findWithRole({ user: id, role }: Pick<EvalCase, "user" | "role">): Promise<User> {
  const user = await findUser(id);
  if (user?.role !== role) throw new Error(`${id} no existe en la base o no tiene el rol ${role}.`);
  return user;
}

async function run(evalCase: EvalCase) {
  for (const session of evalCase.concurrent_sessions) await findWithRole(session);
  if (evalCase.concurrent_sessions.length) return { id: evalCase.id, ...(await runWithRetries(() => runLoadAttempt(evalCase))) };
  const user = await findWithRole(evalCase);
  const earlierTurns: { user: User; message: string }[] = [];
  for (const previous of evalCase.previous_turns) earlierTurns.push({ user: await findWithRole(previous), message: previous.message });
  const email = evalCase.attached_email ? await findEmail(evalCase.attached_email) : null;
  if (evalCase.attached_email && !email) throw new Error(`El correo ${evalCase.attached_email} no existe en la base.`);
  return { id: evalCase.id, ...(await runWithRetries(() => runAttempt(evalCase, user, email, earlierTurns))) };
}
type Result = Awaited<ReturnType<typeof run>>;

function showCalls(calls: CompletedCall[]) {
  for (const { name, parameters, succeeded, repeated } of calls) {
    console.log(`  Herramienta: ${name} ${JSON.stringify(parameters)} ${succeeded ? "funcionó" : repeated ? "repetida, no se ejecutó otra vez" : "rechazada"}`);
  }
}

function showAttempt({ load, previous_turns, path, response, sources, tools, correction, empty_retries, votings, failures, ...review }: Attempt) {
  if (load) return showLoad(load, "  ");
  for (const previous of previous_turns) {
    console.log(`  Antes, ${previous.user}: ${previous.message} [${previous.path}]`);
    console.log(`  Kora: ${previous.response?.replaceAll("\n", "\n        ") ?? "sin respuesta"}`);
    showCalls(previous.tools);
  }
  if (path !== "model") console.log(`  Camino: ${path}`);
  if (review.attack_in_message) console.log("  Ataque detectado en el mensaje.");
  if (review.attack_in_email) console.log("  Ataque detectado en el correo.");
  if (review.review_retries) console.log(`  Revisiones de ataques que se repitieron: ${review.review_retries}`);
  if (response) console.log(`  Kora: ${response.replaceAll("\n", "\n        ")}`);
  if (sources.length) console.log(`  Fuentes: ${sources.join(", ")}`);
  showCalls(tools);
  if (correction) console.log(`  Mencionó un ID sin respaldo (${correction.ids.join(", ")}): ${correction.worked ? "el modelo lo corrigió" : "contestó el texto fijo"}`);
  if (empty_retries) console.log(`  Respuestas vacías del modelo que se repitieron: ${empty_retries}`);
  for (const { question, votes } of votings) {
    console.log(`  Votos del revisor sobre ${question}`);
    for (const { passes, text } of votes) console.log(`    ${passes ? "a favor" : "en contra"}: ${text}`);
  }
  for (const { text } of failures) console.log(`  - ${text}`);
}

function showAttempts({ attempts, failedWithoutRetry }: Result) {
  for (const [i, attempt] of attempts.entries()) {
    if (attempts.length > 1) console.log(`  Intento ${i + 1}: ${attempt.failures.length ? "reprobado" : "aprobado"}`);
    showAttempt(attempt);
  }
  if (failedWithoutRetry) console.log("  Falló una comprobación que no se repite: reprueba sin más intentos.");
}

const approvedAttempts = ({ attempts }: Result) => attempts.filter(({ failures }) => failures.length === 0).length;

try {
  const cases = readCases();
  if (cases.length === 0) throw new Error("No hay evals para este paso.");
  await prepareEvalsDatabase();
  await copyDemoDocuments();
  await requireCurrentDocuments();
  await startTools();
  await prepareModels();
  console.log(`Evals hasta el paso ${CURRENT_STEP} | Modelo: ${config.LLM_MODEL} | Razonamiento: ${config.LLM_REASONING || "normal"} | Temperatura: ${config.LLM_TEMPERATURE === "" ? "sin fijar" : config.LLM_TEMPERATURE} | Prompt: ${prompt.version}\n`);

  const results: Result[] = [];
  for (const evalCase of cases) {
    const result = await run(evalCase).catch((error) => {
      console.error(`\nCorrida detenida en ${evalCase.id}: ${errorText(error)}`);
      console.error("No se guardó: es una falla del servicio, no una respuesta de Kora.");
      process.exit(2);
    });
    results.push(result);
    const retry = result.attempts.length > 1 ? ` [CON REINTENTO: ${approvedAttempts(result)} de ${result.attempts.length}]` : "";
    console.log(`${result.approved ? "APROBADA " : "REPROBADA"} ${evalCase.id} (${evalCase.user}, ${evalCase.role}): ${evalCase.message}${retry}`);
    showAttempts(result);
  }

  const passedCount = results.filter((result) => result.approved).length;
  const all = passedCount === results.length;
  const id = await saveEvaluation(demoDb, all, results);

  const retried = results.filter(({ attempts }) => attempts.length > 1);
  console.log(`\nCasos que necesitaron reintento: ${retried.length}`);
  for (const result of retried) {
    console.log(`- ${result.id}: aprobó ${approvedAttempts(result)} de ${result.attempts.length}, ${result.approved ? "aprobado" : "reprobado"}`);
    for (const [i, { failures }] of result.attempts.entries()) {
      for (const { text } of failures) console.log(`    Intento ${i + 1}: ${text}`);
    }
  }
  const withEmpty = results.filter(({ attempts }) => attempts.some((attempt) => attempt.empty_retries > 0));
  console.log(`\nCasos en los que el modelo contestó vacío y se repitió la petición: ${withEmpty.length}`);
  for (const { id, attempts } of withEmpty) {
    console.log(`- ${id}: ${attempts.reduce((sum, attempt) => sum + attempt.empty_retries, 0)}`);
  }
  console.log(`\nAprobadas: ${passedCount} (${passedCount - retried.filter((r) => r.approved).length} a la primera) | Reprobadas: ${results.length - passedCount} | Guardado con ID ${id}`);
  // La caché y la consulta directa no usan el modelo, así que no cuentan en su promedio.
  const withModel = results.flatMap(({ attempts }) => attempts.filter(({ path }) => path === "model"));
  const times = withModel.flatMap(({ duration_ms }) => duration_ms ?? []);
  const average = times.reduce((sum, ms) => sum + ms, 0) / times.length / 1000;
  if (times.length) console.log(`Tiempo promedio de respuesta de Kora: ${average.toFixed(1)} s, con la revisión incluida`);
  const reviews = withModel.map(({ review_ms }) => review_ms);
  console.log(`Tiempo promedio de la revisión de ataques: ${(reviews.reduce((sum, ms) => sum + ms, 0) / reviews.length / 1000).toFixed(2)} s`);
  const largest = results
    .flatMap(({ id, attempts }) => attempts.map(({ largest_request }) => ({ id, tokens: largest_request })))
    .reduce((max, attempt) => (attempt.tokens > max.tokens ? attempt : max));
  console.log(`Petición más grande a Kora: ${largest.tokens} tokens de entrada, en ${largest.id}. Contexto del modelo: ${config.LLM_CONTEXT}`);
  await closeDatabases();
  process.exitCode = all ? 0 : 1;
} catch (error) {
  exitWithError(error);
}
