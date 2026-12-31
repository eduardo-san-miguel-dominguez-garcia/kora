// Reemplaza los documentos de la base por los de apps/agent/knowledge/documents/.
import { db } from "@kora/database/connection";
import { config } from "@kora/common/config";
import { readDocuments } from "./read-documents.ts";
import { computeEmbeddings } from "../models/embeddings.ts";
import { prepareModels } from "../models/lm-studio.ts";
import { exitWithError } from "@kora/common/errors";

try {
  const documents = readDocuments();
  const points = documents.flatMap((document) => document.points);
  await prepareModels();
  // El embedding de un punto usa solo su texto. El de una sección completa lleva también los títulos.
  const embeddings = await computeEmbeddings(points.map((point) => point.text));

  // Todo o nada: si algo falla, se quedan los documentos anteriores.
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM points");
    for (const [i, p] of points.entries()) {
      await client.query(
        `INSERT INTO points
           (document, title, version, section, section_title, section_text, point, text, embed_model, embedding)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [p.document, p.title, p.version, p.section, p.section_title, p.section_text, p.point, p.text, config.EMBED_MODEL, embeddings[i]],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  for (const { id, points } of documents) console.log(`${id} ${points[0]!.version}: ${points.length} entre puntos y secciones`);
  console.log(`Total: ${points.length} con ${config.EMBED_MODEL}.`);
  await db.end();
} catch (error) {
  exitWithError(error);
}
