// Arranca Turborepo sin telemetría. Solo se apaga con esta variable: turbo.json no tiene esa opción.
import { createRequire } from "node:module";

process.env.TURBO_TELEMETRY_DISABLED = "1";
createRequire(import.meta.url)("turbo/bin/turbo");
