// Arma "detalle", lo que la web muestra en "Qué pasó por dentro". Solo resume lo que ya pasó:
// no lleva el resultado de las herramientas, las instrucciones de Kora ni el texto de los documentos.
import type { ResultadoDelRouter } from "../router/router.ts";
import type { Seccion } from "../conocimiento/busqueda.ts";
import { HerramientasNoDisponibles } from "../herramientas/cliente.ts";

// Junta las secciones de cada documento, en el orden en que las recibió Kora.
function porDocumento(secciones: Seccion[]) {
  return [...new Set(secciones.map(({ documento }) => documento))].map((documento) => {
    const suyas = secciones.filter((seccion) => seccion.documento === documento);
    return {
      documento,
      titulo: suyas[0]!.titulo,
      version: suyas[0]!.version,
      // "encontrada" por la búsqueda, o "agregada" por ser del mismo documento.
      secciones: suyas.map(({ seccion, seccion_titulo, encontrada }) => ({
        seccion,
        titulo: seccion_titulo,
        origen: encontrada ? "encontrada" : "agregada",
      })),
    };
  });
}

export function armarDetalle(r: ResultadoDelRouter) {
  // Si el servidor de herramientas dejó de responder, fue en la última llamada y no se sabe si se hizo.
  const ultima = r.error instanceof HerramientasNoDisponibles ? r.llamadas.at(-1) : undefined;
  return {
    // "cache", "directa" o "modelo". null: la conversación llegó a su límite y no se tomó ninguno.
    camino: r.camino,
    duracion_ms: r.duracionMs,
    // En "mensaje" y "correo", null es que no se revisó o que la revisión falló.
    revision: { duracion_ms: r.revisionMs, mensaje: r.ataqueEnMensaje, correo: r.ataqueEnCorreo },
    // null: no se llegó a buscar.
    documentos: r.secciones && porDocumento(r.secciones),
    llamadas: r.llamadas.map((llamada) => ({
      herramienta: llamada.nombre,
      parametros: llamada.parametros,
      resultado: llamada.funciono ? "funciono" : llamada.repetida ? "repetida" : llamada.cancelada ? "cancelada" : llamada === ultima ? "sin_respuesta" : "rechazada",
      duracion_ms: llamada.duracion_ms,
    })),
    reintentos: {
      revision: r.reintentosDeRevision,
      respuesta_vacia: r.reintentosPorVacia,
      // La respuesta mencionaba un ID sin respaldo y se pidió corregirla.
      correccion_de_ids: r.correccion ? 1 : 0,
    },
    tokens: { entrada: r.tokensEntrada, salida: r.tokensSalida },
  };
}
