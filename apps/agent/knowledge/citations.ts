// Encuentra en una respuesta las citas con el formato (POL-REE, sección 2).
import type { Section } from "./search.ts";

type Citation = { document: string; section: number };

export function readCitations(response: string): Citation[] {
  // Acepta también listas, como "sección 2, 3 y 4", y un punto como "sección 2.1", que cuenta como la sección 2.
  // Después del primero, un número solo es de la lista si le sigue un signo, una "y" o el final:
  // en "POL-ENV, sección 3, 5 días", el 5 no es una sección.
  const format =
    /([A-Z]{3}-[A-Z]{3}),?\s+secci(?:[oó]n|ones)\s+(\d+(?:\.\d+)?(?:(?:,\s*y\s+|,\s*|\s+y\s+)\d+(?:\.\d+)?(?!\d|\.\d|,\d{3})(?=\s*(?:[^\s\p{L}\p{N}$%]|y\s|$)))*)/giu;
  const citations = new Map<string, Citation>();
  for (const [, document, numbers] of response.matchAll(format)) {
    for (const number of numbers!.split(/,\s*y\s+|,\s*|\s+y\s+/)) {
      const citation = { document: document!.toUpperCase(), section: Math.trunc(Number(number)) };
      citations.set(`${citation.document} ${citation.section}`, citation);
    }
  }
  return [...citations.values()];
}

// Separa las citas de secciones que Kora sí recibió de las que no.
export function checkCitations(response: string, received: Section[]) {
  const cited: Section[] = [];
  const invalid: Citation[] = [];
  for (const citation of readCitations(response)) {
    const section = received.find((s) => s.document === citation.document && s.section === citation.section);
    if (section) cited.push(section);
    else invalid.push(citation);
  }
  return { cited, invalid };
}
