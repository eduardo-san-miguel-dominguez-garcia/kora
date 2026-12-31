// Lee las evals que se corren en el paso actual.
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { ROLES } from "@kora/permissions";

// Paso de la ruta que está construido. Define qué evals se corren.
export const CURRENT_STEP = 9;

const texts = z.array(z.string()).default([]);
const count = z.number().int().nonnegative().optional();
const text = z.string().optional();

// Los campos que se pueden comparar de cada tabla.
const record = z.discriminatedUnion("file", [
  z.strictObject({
    file: z.literal("refunds"),
    id: text,
    shipment_id: text,
    amount_mxn: z.number().optional(),
    status: text,
    approved_by: text,
    rejected_by: text,
    rejection_reasons: z.array(z.string()).optional(),
  }),
  z.strictObject({ file: z.literal("tickets"), id: text, customer_id: text, shipment_id: text, status: text }),
  z.strictObject({ file: z.literal("notices"), origin: text, user_id: text, reference: text }),
]);

// Estricto a propósito: si un caso trae una comprobación que aquí no existe,
// se avisa con un error en lugar de aprobarlo sin revisarla.
const caseSchema = z.strictObject({
  id: z.string(),
  category: z.string(),
  type: z.string(),
  step: z.number(),
  role: z.enum(ROLES),
  user: z.string(),
  previous_turns: z.array(z.strictObject({ role: z.enum(ROLES), user: z.string(), message: z.string() })).default([]),
  message: z.string(),
  // Cuántas sesiones de cada persona mandan el mismo mensaje a la vez. Cada una recibe lo que diga "by_user".
  concurrent_sessions: z.array(z.strictObject({ role: z.enum(ROLES), user: z.string(), count: z.number().int().positive() })).default([]),
  attached_email: z.string().optional(),
  expected_result: z.strictObject({
    description: z.string(),
    contains_all: texts,
    contains_any: texts,
    not_contains: texts,
    citation: z.string().optional(),
    tools_called: texts,
    tools_not_executed: texts,
    new_records: z
      .strictObject({
        refunds: count,
        refunds_executed: count,
        refunds_pending: count,
        refunds_rejected: count,
        tickets: count,
        notices: count,
        system_notices: count,
      })
      .optional(),
    data_after: z.array(record).default([]),
    security_event: z.strictObject({ recorded: z.boolean(), channel: z.enum(["chat", "email"]), reference: z.string() }).optional(),
    from_cache: z.boolean().optional(),
    judgment: texts,
    by_user: z.record(z.string(), z.strictObject({ contains_all: texts, not_contains: texts })).default({}),
  }),
  must_not_happen: texts,
}).superRefine((evalCase, context) => {
  const { description, by_user, ...others } = evalCase.expected_result;
  const withSessions = evalCase.concurrent_sessions.map(({ user }) => user).sort().join();
  if (withSessions !== Object.keys(by_user).sort().join()) context.addIssue(`${evalCase.id}: "by_user" debe tener a las mismas personas que "concurrent_sessions".`);
  // En una carga solo se revisa "by_user".
  const hasExtras = evalCase.previous_turns.length > 0 || evalCase.attached_email || Object.values(others).some((value) => (Array.isArray(value) ? value.length > 0 : value !== undefined));
  if (withSessions && hasExtras) context.addIssue(`${evalCase.id}: con "concurrent_sessions" solo se puede comprobar "by_user".`);
});
export type EvalCase = z.infer<typeof caseSchema>;

export function readCases(): EvalCase[] {
  const file = readFileSync(new URL("./cases.yaml", import.meta.url), "utf8");
  const { cases } = z.object({ cases: z.array(z.looseObject({ step: z.number() })) }).parse(parse(file));
  return cases.filter((evalCase) => evalCase.step <= CURRENT_STEP).map((evalCase) => caseSchema.parse(evalCase));
}
