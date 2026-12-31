// Encuentra las secciones más parecidas a una pregunta entre los documentos que el rol puede leer,
// y las entrega con el resto de su documento.
import { db } from "@kora/database/connection";
import { config } from "@kora/common/config";
import { pointsFingerprint, readDocuments, type Point } from "./read-documents.ts";
import { computeEmbeddings } from "../models/embeddings.ts";
import { fingerprint } from "@kora/common/fingerprint";
import { PERMISSIONS, type Role } from "@kora/permissions";

export const SECTION_COUNT = 5;

// El modelo de embeddings pide esta instrucción en la pregunta, pero no en los documentos.
const INSTRUCTION =
  "Instruct: Dada una pregunta de un usuario, encuentra la sección del documento que la responde\nQuery:";

// El filtro de permisos ($2) va aquí: el texto de un documento ajeno nunca sale de la base.
// De cada sección se toma su punto más cercano; <=> es la distancia coseno.
const QUERY = `
  SELECT * FROM (
    SELECT DISTINCT ON (document, section)
      document, title, version, section, section_title, section_text, point,
      embedding <=> $1 AS distance
    FROM points
    WHERE document = ANY($2)
    ORDER BY document, section, distance
  ) AS sections
  ORDER BY distance
  LIMIT $3`;

// Todas las secciones de los documentos encontrados ($1), que vienen del más parecido al menos parecido.
// El filtro de permisos ($2) se repite aquí: no depende de que la primera consulta lo haya aplicado.
const DOCUMENTS_QUERY = `
  SELECT DISTINCT document, title, version, section, section_title, section_text,
         array_position($1::text[], document) AS sequence
  FROM points
  WHERE document = ANY($1) AND document = ANY($2)
  ORDER BY sequence, section`;

type SectionData = Omit<Point, "point" | "text">;
export type FoundSection = SectionData & { point: string; distance: number };
// "found" trae el punto y la distancia de la búsqueda. Es null si la sección se agregó por ser del mismo documento.
export type Section = SectionData & { found: { point: string; distance: number } | null };

export async function computeQuestionEmbedding(question: string, timer?: AbortSignal): Promise<string> {
  const [embedding] = await computeEmbeddings([INSTRUCTION + question], timer);
  return embedding!;
}

export async function querySections(role: Role, embedding: string): Promise<FoundSection[]> {
  const { rows } = await db.query<FoundSection>(QUERY, [embedding, PERMISSIONS[role].documents, SECTION_COUNT]);
  return rows;
}

// Agrega las demás secciones de los mismos documentos, en su orden original.
export async function completeDocuments(role: Role, matches: FoundSection[]): Promise<Section[]> {
  // Vienen por distancia, así que el primer documento es el de la sección más parecida.
  const documents = [...new Set(matches.map(({ document }) => document))];
  const { rows } = await db.query<SectionData & { sequence: number }>(DOCUMENTS_QUERY, [documents, PERMISSIONS[role].documents]);
  return rows.map(({ sequence, ...data }) => {
    const found = matches.find((s) => s.document === data.document && s.section === data.section);
    return { ...data, found: found ? { point: found.point, distance: found.distance } : null };
  });
}

// Lo que recibe Kora.
export async function findSections(role: Role, question: string, timer?: AbortSignal): Promise<Section[]> {
  return completeDocuments(role, await querySections(role, await computeQuestionEmbedding(question, timer)));
}

// Cambia si cambian los documentos, el modelo de embeddings o la forma de buscar. Sin "points", usa los de los archivos.
export function searchFingerprint(points: Point[] = readDocuments().flatMap((document) => document.points)): string {
  return fingerprint(
    JSON.stringify([pointsFingerprint(points), config.EMBED_MODEL, INSTRUCTION, QUERY, SECTION_COUNT, DOCUMENTS_QUERY]),
  );
}
