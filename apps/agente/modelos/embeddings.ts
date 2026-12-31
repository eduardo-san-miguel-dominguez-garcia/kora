// Convierte textos en vectores. Usa su propia configuración, separada de la del LLM.
import { z } from "zod";
import { DIMENSIONES } from "@kora/base-de-datos/vectores";
import { config } from "@kora/comun/configuracion";
import { enviar, exigirModelo } from "./proveedor.ts";

const esquema = z.object({
  model: z.string(),
  data: z.array(z.object({ index: z.number(), embedding: z.array(z.number()).length(DIMENSIONES) })),
});

export class TextoDemasiadoLargo extends Error {
  override message = "El mensaje es demasiado largo para buscar en los documentos. Escríbelo más corto.";
}

// Devuelve cada vector como texto "[0.1,0.2,...]", que es como lo recibe pgvector.
// LM Studio recorta sin avisar los textos que no le caben. Para detectarlo se pide también cada texto
// con una palabra más al final: si los dos vectores son iguales, esa palabra no se leyó.
export async function calcularEmbeddings(textos: string[], reloj?: AbortSignal): Promise<string[]> {
  const vectores = await pedirVectores([...textos, ...textos.map((texto) => `${texto} fin`)], reloj);
  return textos.map((_, i) => {
    const vector = vectores[i]!;
    if (sonIguales(vector, vectores[textos.length + i]!)) throw new TextoDemasiadoLargo();
    return JSON.stringify(vector);
  });
}

const sonIguales = (a: number[], b: number[]) => a.every((valor, i) => Math.abs(valor - b[i]!) < 1e-4);

async function pedirVectores(textos: string[], reloj?: AbortSignal): Promise<number[][]> {
  const datos = await enviar(config.EMBED_BASE_URL, "/embeddings", {}, esquema, {
    model: config.EMBED_MODEL,
    input: textos,
  }, reloj);
  exigirModelo(config.EMBED_MODEL, datos.model);
  if (datos.data.length !== textos.length) {
    throw new Error(`Se pidieron ${textos.length} embeddings y llegaron ${datos.data.length}.`);
  }
  return datos.data.sort((a, b) => a.index - b.index).map(({ embedding }) => embedding);
}
