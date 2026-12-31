// Reemplaza los documentos de la base por los de apps/agente/conocimiento/documentos/.
import { base } from "@kora/base-de-datos/conexion";
import { config } from "@kora/comun/configuracion";
import { leerDocumentos } from "./leer-documentos.ts";
import { calcularEmbeddings } from "../modelos/embeddings.ts";
import { prepararModelos } from "../modelos/lm-studio.ts";
import { terminarConError } from "@kora/comun/errores";

try {
  const documentos = leerDocumentos();
  const puntos = documentos.flatMap((documento) => documento.puntos);
  await prepararModelos();
  // El embedding de un punto usa solo su texto. El de una sección completa lleva también los títulos.
  const embeddings = await calcularEmbeddings(puntos.map((punto) => punto.texto));

  // Todo o nada: si algo falla, se quedan los documentos anteriores.
  const cliente = await base.connect();
  try {
    await cliente.query("BEGIN");
    await cliente.query("DELETE FROM puntos");
    for (const [i, p] of puntos.entries()) {
      await cliente.query(
        `INSERT INTO puntos
           (documento, titulo, version, seccion, seccion_titulo, seccion_texto, punto, texto, embed_modelo, embedding)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [p.documento, p.titulo, p.version, p.seccion, p.seccion_titulo, p.seccion_texto, p.punto, p.texto, config.EMBED_MODEL, embeddings[i]],
      );
    }
    await cliente.query("COMMIT");
  } catch (error) {
    await cliente.query("ROLLBACK");
    throw error;
  } finally {
    cliente.release();
  }

  for (const { id, puntos } of documentos) console.log(`${id} ${puntos[0]!.version}: ${puntos.length} entre puntos y secciones`);
  console.log(`Total: ${puntos.length} con ${config.EMBED_MODEL}.`);
  await base.end();
} catch (error) {
  terminarConError(error);
}
