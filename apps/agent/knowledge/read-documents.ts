// Lee apps/agent/knowledge/documents/ y separa cada documento en puntos numerados.
// Cada sección completa cuenta también como un punto, con el número de la sección.
import { readdirSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { db } from "@kora/database/connection";
import { config } from "@kora/common/config";
import { errorText } from "@kora/common/errors";
import { fingerprint } from "@kora/common/fingerprint";
import { DOCUMENTS, PERMISSIONS, ROLES, type DocumentId, type Role } from "@kora/permissions";

const FOLDER = new URL("./documents/", import.meta.url);

export type Point = {
  document: DocumentId;
  title: string;
  version: string;
  section: number;
  section_title: string;
  section_text: string;
  point: string;
  text: string;
};
type ParsedDocument = { id: DocumentId; roles: Role[]; points: Point[] };

const frontmatterSchema = z.object({
  id: z.enum(Object.keys(DOCUMENTS) as DocumentId[]),
  title: z.string(),
  version: z.string(),
  allowed_roles: z.array(z.enum(ROLES)),
});

export function readDocuments(): ParsedDocument[] {
  const documents = readdirSync(FOLDER)
    .filter((file) => file.endsWith(".md"))
    .sort()
    .map((file) => {
      try {
        return readDocument(readFileSync(new URL(file, FOLDER), "utf8").replaceAll("\r\n", "\n"));
      } catch (error) {
        throw new Error(`apps/agent/knowledge/documents/${file}: ${errorText(error)}`);
      }
    });
  checkPermissions(documents);
  return documents;
}

function readDocument(file: string): ParsedDocument {
  const parts = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(file);
  if (!parts) throw new Error('falta el encabezado entre líneas "---".');
  const { id, title, version, allowed_roles } = frontmatterSchema.parse(parse(parts[1]!));

  // El primer pedazo es el título del documento; los demás son las secciones.
  const sections = parts[2]!.split(/^## /m).slice(1);
  const points = sections.flatMap((block) => {
    const [heading = "", ...lines] = block.trim().split("\n");
    const data = /^(\d+)\. (.+)$/.exec(heading);
    if (!data) throw new Error(`la sección "${heading}" no tiene el formato "## 1. Título".`);
    const section = {
      document: id,
      title,
      version,
      section: Number(data[1]),
      section_title: data[2]!,
      section_text: lines.join("\n").trim(),
    };
    // Los títulos dicen de qué trata una lista: "Animales vivos" solo no dice que está prohibido.
    const complete = { point: data[1]!, text: `${title}. ${section.section_title}.\n${section.section_text}` };
    return [complete, ...readPoints(lines, data[1]!)].map((point) => ({ ...section, ...point }));
  });
  if (points.length === 0) throw new Error("no tiene secciones.");
  return { id, roles: allowed_roles, points };
}

// Un punto es una línea "2.1 Texto" o una fila de tabla que empieza con su número.
function readPoints(lines: string[], section: string): Pick<Point, "point" | "text">[] {
  const points: Pick<Point, "point" | "text">[] = [];
  let columns: string[] = [];

  for (const line of lines) {
    if (line.trim() === "" || /^\|[-|: ]+\|$/.test(line)) continue;

    let point: string;
    let text: string;
    if (line.startsWith("|")) {
      const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
      if (cells[0] === "Sección") {
        columns = cells;
        continue;
      }
      point = cells[0] ?? "";
      text = rowToText(columns, cells);
    } else {
      [, point = "", text = ""] = /^(\d+\.\d+) (.+)$/.exec(line) ?? [];
    }
    // Es mejor detener la carga que perder una regla sin avisar.
    if (!text || !new RegExp(`^${section}\\.\\d+$`).test(point)) {
      throw new Error(`en la sección ${section} hay una línea que no es un punto numerado: "${line}"`);
    }
    points.push({ point, text });
  }
  return points;
}

// "Soporte: mínimo $17,000.00, máximo $19,000.00"
function rowToText(columns: string[], [, name, ...values]: string[]): string {
  const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
  return `${name}: ${values.map((value, i) => `${lowerFirst(columns[i + 2] ?? "")} ${value}`).join(", ")}`;
}

function checkPermissions(documents: ParsedDocument[]): void {
  for (const id of Object.keys(DOCUMENTS) as DocumentId[]) {
    const found = documents.filter((document) => document.id === id);
    if (found.length !== 1) {
      throw new Error(`Debe haber un archivo con el documento ${id} en apps/agent/knowledge/documents/ y hay ${found.length}.`);
    }
    const inFile = ROLES.filter((role) => found[0]!.roles.includes(role)).join(", ");
    const inPermissions = ROLES.filter((role) => PERMISSIONS[role].documents.includes(id)).join(", ");
    if (inFile !== inPermissions) {
      throw new Error(
        `Los roles de ${id} no coinciden. En el documento: ${inFile || "ninguno"}. En packages/permissions/permissions.ts: ${inPermissions || "ninguno"}.`,
      );
    }
  }
}

export function pointsFingerprint(points: Point[]): string {
  const rows = points.map((p) =>
    JSON.stringify([p.document, p.title, p.version, p.section, p.section_title, p.section_text, p.point, p.text]),
  );
  return fingerprint(rows.sort().join("\n"));
}

// Los que están en la base, que son los que recibe Kora.
export async function readLoadedPoints(): Promise<(Point & { embed_model: string })[]> {
  const { rows } = await db.query(
    `SELECT document, title, version, section, section_title, section_text, point, text, embed_model
     FROM points`,
  );
  return rows;
}

// Lo cargado en la base debe ser igual a los archivos y venir del modelo de embeddings configurado.
export async function requireCurrentDocuments(): Promise<void> {
  const rows = await readLoadedPoints().catch((error) => {
    throw new Error(`La base "${config.DB_NAME}" no está lista (${errorText(error)}). ¿Ya corriste "pnpm db:create"?`);
  });
  const inFiles = readDocuments().flatMap((document) => document.points);
  const sameModel = rows.every((row) => row.embed_model === config.EMBED_MODEL);
  if (!sameModel || pointsFingerprint(rows) !== pointsFingerprint(inFiles)) {
    throw new Error('Los documentos cargados no están al día. Corre "pnpm docs:load".');
  }
}
