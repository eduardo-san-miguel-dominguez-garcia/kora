// Cambia si cambia cualquier archivo de esta carpeta: las reglas de la caché, la lista de consultas directas o sus plantillas.
import { readdirSync, readFileSync } from "node:fs";
import { huella } from "@kora/comun/huella";

const CARPETA = new URL("./", import.meta.url);

const calculada = huella(
  JSON.stringify(
    readdirSync(CARPETA)
      .sort()
      .map((archivo) => [archivo, readFileSync(new URL(archivo, CARPETA), "utf8").replaceAll("\r\n", "\n")]),
  ),
);

export const huellaDelRouter = () => calculada;
