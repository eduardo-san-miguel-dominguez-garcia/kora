// Carga el .env de la raíz. Lo que ya esté definido en la terminal tiene prioridad.
// No se usa "node --env-file": junto con --watch, Node vigila toda la carpeta del .env, con todo y node_modules.
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = fileURLToPath(new URL("../../.env", import.meta.url));
if (existsSync(file)) process.loadEnvFile(file);
