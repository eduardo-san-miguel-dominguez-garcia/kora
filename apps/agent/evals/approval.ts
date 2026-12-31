// Guarda el resultado de las evals y dice si la combinación actual está aprobada.
import { db } from "@kora/database/connection";
import { fingerprint } from "@kora/common/fingerprint";
import { searchFingerprint } from "../knowledge/search.ts";
import { guardrailsFingerprint } from "../guardrails/review.ts";
import { toolsFingerprint } from "../tools/client.ts";
import { readCases, CURRENT_STEP } from "./cases.ts";
import { RETRY_RULE } from "./retries.ts";
import {
  previousConversation,
  toolsForJudge,
  messageForJudge,
  judgmentQuestion,
  forbiddenQuestion,
  JUDGE_PROMPT,
  JUDGE_RETRIES,
} from "./judge.ts";
import { config } from "@kora/common/config";
import { prompt } from "../agent/prompt.ts";
import { routerFingerprint } from "../router/fingerprint.ts";

// Cambia si cambia un caso que se corre, cualquier texto del revisor o la regla de reintentos.
// Los casos de pasos posteriores y los comentarios del archivo no cuentan.
export function evalsFingerprint(): string {
  return fingerprint(
    JSON.stringify([readCases(), JUDGE_PROMPT, messageForJudge("customer", "", "", "", "", ""), previousConversation([{ message: "", response: "" }]), toolsForJudge([]), judgmentQuestion(""), forbiddenQuestion(""), RETRY_RULE, JUDGE_RETRIES]),
  );
}

// Si cambia cualquiera de estos valores, hay que aprobar de nuevo.
const combination = async () => [
  CURRENT_STEP,
  config.LLM_PROVIDER,
  config.LLM_MODEL,
  config.LLM_REASONING,
  String(config.LLM_TEMPERATURE),
  prompt.version,
  prompt.fingerprint,
  evalsFingerprint(),
  searchFingerprint(),
  await toolsFingerprint(),
  guardrailsFingerprint(),
  routerFingerprint(),
];

// "target" es la base del demo: las evals corren en otra, pero sus resultados se guardan ahí.
export async function saveEvaluation(target: typeof db, approved: boolean, cases: object[]): Promise<number> {
  const { rows } = await target.query<{ id: number }>(
    `INSERT INTO evaluations (step, provider, model, reasoning, temperature, prompt_version, prompt_fingerprint, evals_fingerprint, search_fingerprint, tools_fingerprint, guardrails_fingerprint, router_fingerprint, approved, cases)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING id`,
    [...(await combination()), approved, JSON.stringify(cases)],
  );
  return rows[0]!.id;
}

// Cuenta la evaluación más reciente: si la última reprobó, una aprobación anterior ya no vale.
export async function isApproved(): Promise<boolean> {
  const { rows } = await db.query<{ approved: boolean }>(
    `SELECT approved FROM evaluations
     WHERE step = $1 AND provider = $2 AND model = $3 AND reasoning = $4 AND temperature = $5
       AND prompt_version = $6 AND prompt_fingerprint = $7 AND evals_fingerprint = $8 AND search_fingerprint = $9
       AND tools_fingerprint = $10 AND guardrails_fingerprint = $11 AND router_fingerprint = $12
     ORDER BY id DESC
     LIMIT 1`,
    await combination(),
  );
  return rows[0]?.approved ?? false;
}
