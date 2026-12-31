// Enciende servidores solo para las evals y las pruebas. Heredan la configuración de este proceso,
// así que usan la base "kora_evaluations" y otros puertos: pueden convivir con "pnpm dev".
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const startTools = () => startServer("../../tools/server.ts");

// La misma API del chat, en su propio proceso. Devuelve su dirección. Antes hay que encender las herramientas.
export const startApi = () => startServer("../api/server.ts", "--evals");

async function startServer(file: string, ...options: string[]): Promise<string> {
  const server = spawn(process.execPath, [fileURLToPath(new URL(file, import.meta.url)), ...options], {
    env: process.env,
    stdio: ["ignore", "pipe", "inherit"],
    windowsHide: true,
  });
  process.on("exit", () => server.kill());
  const address = await new Promise<string>((ready, reject) => {
    // Escribe su dirección cuando ya está listo. Si no puede arrancar, se cierra solo.
    server.stdout.on("data", (text) => {
      const found = /http:\/\/127\.0\.0\.1:\d+/.exec(String(text));
      if (found) ready(found[0]);
    });
    server.once("error", reject);
    server.once("exit", () => reject(new Error(`El servidor ${file} de las evals no pudo arrancar.`)));
  });
  // No impide que el proceso termine.
  server.unref();
  (server.stdout as unknown as { unref(): void }).unref();
  return address;
}
