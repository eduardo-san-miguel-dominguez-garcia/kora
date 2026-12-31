// Cambia si cambia cualquier archivo de esta carpeta: las reglas de la caché, la lista de consultas directas o sus plantillas.
import { readdirSync, readFileSync } from "node:fs";
import { fingerprint } from "@kora/common/fingerprint";

const FOLDER = new URL("./", import.meta.url);

const computed = fingerprint(
  JSON.stringify(
    readdirSync(FOLDER)
      .sort()
      .map((file) => [file, readFileSync(new URL(file, FOLDER), "utf8").replaceAll("\r\n", "\n")]),
  ),
);

export const routerFingerprint = () => computed;
