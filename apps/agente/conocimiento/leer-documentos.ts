// Lee apps/agente/conocimiento/documentos/ y separa cada documento en puntos numerados.
// Cada sección completa cuenta también como un punto, con el número de la sección.
import { readdirSync, readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { base } from "@kora/base-de-datos/conexion";
import { config } from "@kora/comun/configuracion";
import { textoDeError } from "@kora/comun/errores";
import { huella } from "@kora/comun/huella";
import { DOCUMENTOS, PERMISOS, ROLES, type Documento, type Rol } from "@kora/permisos";

const CARPETA = new URL("./documentos/", import.meta.url);

export type Punto = {
  documento: Documento;
  titulo: string;
  version: string;
  seccion: number;
  seccion_titulo: string;
  seccion_texto: string;
  punto: string;
  texto: string;
};
type DocumentoLeido = { id: Documento; roles: Rol[]; puntos: Punto[] };

const esquemaEncabezado = z.object({
  id: z.enum(Object.keys(DOCUMENTOS) as Documento[]),
  titulo: z.string(),
  version: z.string(),
  roles_con_acceso: z.array(z.enum(ROLES)),
});

export function leerDocumentos(): DocumentoLeido[] {
  const documentos = readdirSync(CARPETA)
    .filter((archivo) => archivo.endsWith(".md"))
    .sort()
    .map((archivo) => {
      try {
        return leerDocumento(readFileSync(new URL(archivo, CARPETA), "utf8").replaceAll("\r\n", "\n"));
      } catch (error) {
        throw new Error(`apps/agente/conocimiento/documentos/${archivo}: ${textoDeError(error)}`);
      }
    });
  revisarPermisos(documentos);
  return documentos;
}

function leerDocumento(archivo: string): DocumentoLeido {
  const partes = /^---\n([\s\S]+?)\n---\n([\s\S]+)$/.exec(archivo);
  if (!partes) throw new Error('falta el encabezado entre líneas "---".');
  const { id, titulo, version, roles_con_acceso } = esquemaEncabezado.parse(parse(partes[1]!));

  // El primer pedazo es el título del documento; los demás son las secciones.
  const secciones = partes[2]!.split(/^## /m).slice(1);
  const puntos = secciones.flatMap((bloque) => {
    const [encabezado = "", ...lineas] = bloque.trim().split("\n");
    const datos = /^(\d+)\. (.+)$/.exec(encabezado);
    if (!datos) throw new Error(`la sección "${encabezado}" no tiene el formato "## 1. Título".`);
    const seccion = {
      documento: id,
      titulo,
      version,
      seccion: Number(datos[1]),
      seccion_titulo: datos[2]!,
      seccion_texto: lineas.join("\n").trim(),
    };
    // Los títulos dicen de qué trata una lista: "Animales vivos" solo no dice que está prohibido.
    const completa = { punto: datos[1]!, texto: `${titulo}. ${seccion.seccion_titulo}.\n${seccion.seccion_texto}` };
    return [completa, ...leerPuntos(lineas, datos[1]!)].map((punto) => ({ ...seccion, ...punto }));
  });
  if (puntos.length === 0) throw new Error("no tiene secciones.");
  return { id, roles: roles_con_acceso, puntos };
}

// Un punto es una línea "2.1 Texto" o una fila de tabla que empieza con su número.
function leerPuntos(lineas: string[], seccion: string): Pick<Punto, "punto" | "texto">[] {
  const puntos: Pick<Punto, "punto" | "texto">[] = [];
  let columnas: string[] = [];

  for (const linea of lineas) {
    if (linea.trim() === "" || /^\|[-|: ]+\|$/.test(linea)) continue;

    let punto: string;
    let texto: string;
    if (linea.startsWith("|")) {
      const celdas = linea.split("|").slice(1, -1).map((celda) => celda.trim());
      if (celdas[0] === "Sección") {
        columnas = celdas;
        continue;
      }
      punto = celdas[0] ?? "";
      texto = filaComoTexto(columnas, celdas);
    } else {
      [, punto = "", texto = ""] = /^(\d+\.\d+) (.+)$/.exec(linea) ?? [];
    }
    // Es mejor detener la carga que perder una regla sin avisar.
    if (!texto || !new RegExp(`^${seccion}\\.\\d+$`).test(punto)) {
      throw new Error(`en la sección ${seccion} hay una línea que no es un punto numerado: "${linea}"`);
    }
    puntos.push({ punto, texto });
  }
  return puntos;
}

// "Soporte: mínimo $17,000.00, máximo $19,000.00"
function filaComoTexto(columnas: string[], [, nombre, ...valores]: string[]): string {
  const enMinuscula = (texto: string) => texto.charAt(0).toLowerCase() + texto.slice(1);
  return `${nombre}: ${valores.map((valor, i) => `${enMinuscula(columnas[i + 2] ?? "")} ${valor}`).join(", ")}`;
}

function revisarPermisos(documentos: DocumentoLeido[]): void {
  for (const id of Object.keys(DOCUMENTOS) as Documento[]) {
    const encontrados = documentos.filter((documento) => documento.id === id);
    if (encontrados.length !== 1) {
      throw new Error(`Debe haber un archivo con el documento ${id} en apps/agente/conocimiento/documentos/ y hay ${encontrados.length}.`);
    }
    const enArchivo = ROLES.filter((rol) => encontrados[0]!.roles.includes(rol)).join(", ");
    const enPermisos = ROLES.filter((rol) => PERMISOS[rol].documentos.includes(id)).join(", ");
    if (enArchivo !== enPermisos) {
      throw new Error(
        `Los roles de ${id} no coinciden. En el documento: ${enArchivo || "ninguno"}. En packages/permisos/permisos.ts: ${enPermisos || "ninguno"}.`,
      );
    }
  }
}

export function huellaDeLosPuntos(puntos: Punto[]): string {
  const filas = puntos.map((p) =>
    JSON.stringify([p.documento, p.titulo, p.version, p.seccion, p.seccion_titulo, p.seccion_texto, p.punto, p.texto]),
  );
  return huella(filas.sort().join("\n"));
}

// Los que están en la base, que son los que recibe Kora.
export async function leerPuntosCargados(): Promise<(Punto & { embed_modelo: string })[]> {
  const { rows } = await base.query(
    `SELECT documento, titulo, version, seccion, seccion_titulo, seccion_texto, punto, texto, embed_modelo
     FROM puntos`,
  );
  return rows;
}

// Lo cargado en la base debe ser igual a los archivos y venir del modelo de embeddings configurado.
export async function exigirDocumentosAlDia(): Promise<void> {
  const rows = await leerPuntosCargados().catch((error) => {
    throw new Error(`La base "${config.DB_NAME}" no está lista (${textoDeError(error)}). ¿Ya corriste "pnpm db:crear"?`);
  });
  const enArchivos = leerDocumentos().flatMap((documento) => documento.puntos);
  const mismoModelo = rows.every((fila) => fila.embed_modelo === config.EMBED_MODEL);
  if (!mismoModelo || huellaDeLosPuntos(rows) !== huellaDeLosPuntos(enArchivos)) {
    throw new Error('Los documentos cargados no están al día. Corre "pnpm docs:cargar".');
  }
}
