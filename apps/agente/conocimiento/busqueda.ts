// Encuentra las secciones más parecidas a una pregunta entre los documentos que el rol puede leer,
// y las entrega con el resto de su documento.
import { base } from "@kora/base-de-datos/conexion";
import { config } from "@kora/comun/configuracion";
import { huellaDeLosPuntos, leerDocumentos, type Punto } from "./leer-documentos.ts";
import { calcularEmbeddings } from "../modelos/embeddings.ts";
import { huella } from "@kora/comun/huella";
import { PERMISOS, type Rol } from "@kora/permisos";

export const CUANTAS_SECCIONES = 5;

// El modelo de embeddings pide esta instrucción en la pregunta, pero no en los documentos.
const INSTRUCCION =
  "Instruct: Dada una pregunta de un usuario, encuentra la sección del documento que la responde\nQuery:";

// El filtro de permisos ($2) va aquí: el texto de un documento ajeno nunca sale de la base.
// De cada sección se toma su punto más cercano; <=> es la distancia coseno.
const CONSULTA = `
  SELECT * FROM (
    SELECT DISTINCT ON (documento, seccion)
      documento, titulo, version, seccion, seccion_titulo, seccion_texto, punto,
      embedding <=> $1 AS distancia
    FROM puntos
    WHERE documento = ANY($2)
    ORDER BY documento, seccion, distancia
  ) AS secciones
  ORDER BY distancia
  LIMIT $3`;

// Todas las secciones de los documentos encontrados ($1), que vienen del más parecido al menos parecido.
// El filtro de permisos ($2) se repite aquí: no depende de que la primera consulta lo haya aplicado.
const CONSULTA_DE_DOCUMENTOS = `
  SELECT DISTINCT documento, titulo, version, seccion, seccion_titulo, seccion_texto,
         array_position($1::text[], documento) AS orden
  FROM puntos
  WHERE documento = ANY($1) AND documento = ANY($2)
  ORDER BY orden, seccion`;

type DatosDeSeccion = Omit<Punto, "punto" | "texto">;
export type SeccionEncontrada = DatosDeSeccion & { punto: string; distancia: number };
// "encontrada" trae el punto y la distancia de la búsqueda. Es null si la sección se agregó por ser del mismo documento.
export type Seccion = DatosDeSeccion & { encontrada: { punto: string; distancia: number } | null };

export async function calcularEmbeddingDePregunta(pregunta: string, reloj?: AbortSignal): Promise<string> {
  const [embedding] = await calcularEmbeddings([INSTRUCCION + pregunta], reloj);
  return embedding!;
}

export async function consultarSecciones(rol: Rol, embedding: string): Promise<SeccionEncontrada[]> {
  const { rows } = await base.query<SeccionEncontrada>(CONSULTA, [embedding, PERMISOS[rol].documentos, CUANTAS_SECCIONES]);
  return rows;
}

// Agrega las demás secciones de los mismos documentos, en su orden original.
export async function completarDocumentos(rol: Rol, encontradas: SeccionEncontrada[]): Promise<Seccion[]> {
  // Vienen por distancia, así que el primer documento es el de la sección más parecida.
  const documentos = [...new Set(encontradas.map(({ documento }) => documento))];
  const { rows } = await base.query<DatosDeSeccion & { orden: number }>(CONSULTA_DE_DOCUMENTOS, [documentos, PERMISOS[rol].documentos]);
  return rows.map(({ orden, ...datos }) => {
    const encontrada = encontradas.find((s) => s.documento === datos.documento && s.seccion === datos.seccion);
    return { ...datos, encontrada: encontrada ? { punto: encontrada.punto, distancia: encontrada.distancia } : null };
  });
}

// Lo que recibe Kora.
export async function buscarSecciones(rol: Rol, pregunta: string, reloj?: AbortSignal): Promise<Seccion[]> {
  return completarDocumentos(rol, await consultarSecciones(rol, await calcularEmbeddingDePregunta(pregunta, reloj)));
}

// Cambia si cambian los documentos, el modelo de embeddings o la forma de buscar. Sin "puntos", usa los de los archivos.
export function huellaDeLaBusqueda(puntos: Punto[] = leerDocumentos().flatMap((documento) => documento.puntos)): string {
  return huella(
    JSON.stringify([huellaDeLosPuntos(puntos), config.EMBED_MODEL, INSTRUCCION, CONSULTA, CUANTAS_SECCIONES, CONSULTA_DE_DOCUMENTOS]),
  );
}
