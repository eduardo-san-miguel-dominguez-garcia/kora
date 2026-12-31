// Arma "details", lo que la web muestra en "Qué pasó por dentro". Solo resume lo que ya pasó:
// no lleva el resultado de las herramientas, las instrucciones de Kora ni el texto de los documentos.
import type { RouterResult } from "../router/router.ts";
import type { Section } from "../knowledge/search.ts";
import { ToolsUnavailable } from "../tools/client.ts";

// Junta las secciones de cada documento, en el orden en que las recibió Kora.
function byDocument(sections: Section[]) {
  return [...new Set(sections.map(({ document }) => document))].map((document) => {
    const own = sections.filter((section) => section.document === document);
    return {
      document,
      title: own[0]!.title,
      version: own[0]!.version,
      // "found" por la búsqueda, o "added" por ser del mismo documento.
      sections: own.map(({ section, section_title, found }) => ({
        section,
        title: section_title,
        origin: found ? "found" : "added",
      })),
    };
  });
}

export function buildDetails(r: RouterResult) {
  // Si el servidor de herramientas dejó de responder, fue en la última llamada y no se sabe si se hizo.
  const last = r.error instanceof ToolsUnavailable ? r.calls.at(-1) : undefined;
  return {
    // "cache", "direct" o "model". null: la conversación llegó a su límite y no se tomó ninguno.
    path: r.path,
    duration_ms: r.durationMs,
    // En "message" y "email", null es que no se revisó o que la revisión falló.
    review: { duration_ms: r.reviewMs, message: r.attackInMessage, email: r.attackInEmail },
    // null: no se llegó a buscar.
    documents: r.sections && byDocument(r.sections),
    calls: r.calls.map((call) => ({
      tool: call.name,
      parameters: call.parameters,
      result: call.succeeded ? "succeeded" : call.repeated ? "repeated" : call.canceled ? "canceled" : call === last ? "no_response" : "rejected",
      duration_ms: call.duration_ms,
    })),
    retries: {
      review: r.reviewRetries,
      empty_response: r.emptyRetries,
      // La respuesta mencionaba un ID sin respaldo y se pidió corregirla.
      id_correction: r.correction ? 1 : 0,
    },
    tokens: { input: r.inputTokens, output: r.outputTokens },
  };
}
