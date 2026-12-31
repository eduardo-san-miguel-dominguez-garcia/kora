// Hace que todo el proceso use la base "kora_evals" y un servidor de herramientas propio, para no tocar los datos del demo.
// Debe ser el primer import del archivo que lo use: cambia la configuración antes de que alguien la lea.
import "@kora/comun/entorno";

export const BASE_DE_EVALS = "kora_evals";
// Donde sí se guardan los resultados de las evaluaciones.
export const BASE_DEL_DEMO = process.env.DB_NAME ?? "";

if (!BASE_DEL_DEMO) throw new Error("Falta DB_NAME en tu archivo .env.");
if (BASE_DEL_DEMO === BASE_DE_EVALS) {
  throw new Error(`DB_NAME no puede ser "${BASE_DE_EVALS}": esa base se borra en cada caso de las evals.`);
}
process.env.DB_NAME = BASE_DE_EVALS;
process.env.HERRAMIENTAS_URL = "http://127.0.0.1:4002/mcp";
