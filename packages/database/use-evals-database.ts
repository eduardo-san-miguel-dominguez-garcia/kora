// Hace que todo el proceso use la base "kora_evaluations" y un servidor de herramientas propio, para no tocar los datos del demo.
// Debe ser el primer import del archivo que lo use: cambia la configuración antes de que alguien la lea.
import "@kora/common/environment";

export const EVALS_DATABASE = "kora_evaluations";
// Donde sí se guardan los resultados de las evaluaciones.
export const DEMO_DATABASE = process.env.DB_NAME ?? "";

if (!DEMO_DATABASE) throw new Error("Falta DB_NAME en tu archivo .env.");
if (DEMO_DATABASE === EVALS_DATABASE) {
  throw new Error(`DB_NAME no puede ser "${EVALS_DATABASE}": esa base se borra en cada caso de las evals.`);
}
process.env.DB_NAME = EVALS_DATABASE;
process.env.TOOLS_URL = "http://127.0.0.1:4002/mcp";
