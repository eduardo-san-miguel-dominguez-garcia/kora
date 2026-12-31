// Convierte textos en vectores. Usa su propia configuración, separada de la del LLM.
import { z } from "zod";
import { DIMENSIONS } from "@kora/database/vectors";
import { config } from "@kora/common/config";
import { send, requireModel } from "./provider.ts";

const schema = z.object({
  model: z.string(),
  data: z.array(z.object({ index: z.number(), embedding: z.array(z.number()).length(DIMENSIONS) })),
});

export class TextTooLong extends Error {
  override message = "El mensaje es demasiado largo para buscar en los documentos. Escríbelo más corto.";
}

// Devuelve cada vector como texto "[0.1,0.2,...]", que es como lo recibe pgvector.
// LM Studio recorta sin avisar los textos que no le caben. Para detectarlo se pide también cada texto
// con una palabra más al final: si los dos vectores son iguales, esa palabra no se leyó.
export async function computeEmbeddings(texts: string[], timer?: AbortSignal): Promise<string[]> {
  const vectors = await requestVectors([...texts, ...texts.map((text) => `${text} fin`)], timer);
  return texts.map((_, i) => {
    const vector = vectors[i]!;
    if (areEqual(vector, vectors[texts.length + i]!)) throw new TextTooLong();
    return JSON.stringify(vector);
  });
}

const areEqual = (a: number[], b: number[]) => a.every((value, i) => Math.abs(value - b[i]!) < 1e-4);

async function requestVectors(texts: string[], timer?: AbortSignal): Promise<number[][]> {
  const data = await send(config.EMBED_BASE_URL, "/embeddings", {}, schema, {
    model: config.EMBED_MODEL,
    input: texts,
  }, timer);
  requireModel(config.EMBED_MODEL, data.model);
  if (data.data.length !== texts.length) {
    throw new Error(`Se pidieron ${texts.length} embeddings y llegaron ${data.data.length}.`);
  }
  return data.data.sort((a, b) => a.index - b.index).map(({ embedding }) => embedding);
}
