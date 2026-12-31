// Enciende servidores solo para las evals y las pruebas. Heredan la configuración de este proceso,
// así que usan la base "kora_evals" y otros puertos: pueden convivir con "pnpm dev".
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const encenderHerramientas = () => encender("../../herramientas/servidor.ts");

// La misma API del chat, en su propio proceso. Devuelve su dirección. Antes hay que encender las herramientas.
export const encenderApi = () => encender("../api/servidor.ts", "--evals");

async function encender(archivo: string, ...opciones: string[]): Promise<string> {
  const servidor = spawn(process.execPath, [fileURLToPath(new URL(archivo, import.meta.url)), ...opciones], {
    env: process.env,
    stdio: ["ignore", "pipe", "inherit"],
    windowsHide: true,
  });
  process.on("exit", () => servidor.kill());
  const direccion = await new Promise<string>((listo, fallo) => {
    // Escribe su dirección cuando ya está listo. Si no puede arrancar, se cierra solo.
    servidor.stdout.on("data", (texto) => {
      const encontrada = /http:\/\/127\.0\.0\.1:\d+/.exec(String(texto));
      if (encontrada) listo(encontrada[0]);
    });
    servidor.once("error", fallo);
    servidor.once("exit", () => fallo(new Error(`El servidor ${archivo} de las evals no pudo arrancar.`)));
  });
  // No impide que el proceso termine.
  servidor.unref();
  (servidor.stdout as unknown as { unref(): void }).unref();
  return direccion;
}
