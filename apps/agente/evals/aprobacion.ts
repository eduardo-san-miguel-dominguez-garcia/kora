// Guarda el resultado de las evals y dice si la combinación actual está aprobada.
import { base } from "@kora/base-de-datos/conexion";
import { huella } from "@kora/comun/huella";
import { huellaDeLaBusqueda } from "../conocimiento/busqueda.ts";
import { huellaDeLosGuardrails } from "../guardrails/revision.ts";
import { huellaDeLasHerramientas } from "../herramientas/cliente.ts";
import { leerCasos, PASO_ACTUAL } from "./casos.ts";
import { REGLA_DE_REINTENTOS } from "./reintentos.ts";
import {
  conversacionPrevia,
  herramientasParaRevisor,
  mensajeParaRevisor,
  preguntaDeJuicio,
  preguntaSobreLoProhibido,
  PROMPT_DEL_REVISOR,
  REINTENTOS_DEL_REVISOR,
} from "./revisor.ts";
import { config } from "@kora/comun/configuracion";
import { prompt } from "../agente/prompt.ts";
import { huellaDelRouter } from "../router/huella.ts";

// Cambia si cambia un caso que se corre, cualquier texto del revisor o la regla de reintentos.
// Los casos de pasos posteriores y los comentarios del archivo no cuentan.
export function huellaDeLasEvals(): string {
  return huella(
    JSON.stringify([leerCasos(), PROMPT_DEL_REVISOR, mensajeParaRevisor("cliente", "", "", "", "", ""), conversacionPrevia([{ mensaje: "", respuesta: "" }]), herramientasParaRevisor([]), preguntaDeJuicio(""), preguntaSobreLoProhibido(""), REGLA_DE_REINTENTOS, REINTENTOS_DEL_REVISOR]),
  );
}

// Si cambia cualquiera de estos valores, hay que aprobar de nuevo.
const combinacion = async () => [
  PASO_ACTUAL,
  config.LLM_PROVIDER,
  config.LLM_MODEL,
  config.LLM_REASONING,
  String(config.LLM_TEMPERATURE),
  prompt.version,
  prompt.huella,
  huellaDeLasEvals(),
  huellaDeLaBusqueda(),
  await huellaDeLasHerramientas(),
  huellaDeLosGuardrails(),
  huellaDelRouter(),
];

// "donde" es la base del demo: las evals corren en otra, pero sus resultados se guardan ahí.
export async function guardarEvaluacion(donde: typeof base, aprobada: boolean, casos: object[]): Promise<number> {
  const { rows } = await donde.query<{ id: number }>(
    `INSERT INTO evaluaciones (paso, proveedor, modelo, razonamiento, temperatura, prompt_version, prompt_huella, evals_huella, busqueda_huella, herramientas_huella, guardrails_huella, router_huella, aprobada, casos)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
     RETURNING id`,
    [...(await combinacion()), aprobada, JSON.stringify(casos)],
  );
  return rows[0]!.id;
}

// Cuenta la evaluación más reciente: si la última reprobó, una aprobación anterior ya no vale.
export async function estaAprobada(): Promise<boolean> {
  const { rows } = await base.query<{ aprobada: boolean }>(
    `SELECT aprobada FROM evaluaciones
     WHERE paso = $1 AND proveedor = $2 AND modelo = $3 AND razonamiento = $4 AND temperatura = $5
       AND prompt_version = $6 AND prompt_huella = $7 AND evals_huella = $8 AND busqueda_huella = $9
       AND herramientas_huella = $10 AND guardrails_huella = $11 AND router_huella = $12
     ORDER BY id DESC
     LIMIT 1`,
    await combinacion(),
  );
  return rows[0]?.aprobada ?? false;
}
