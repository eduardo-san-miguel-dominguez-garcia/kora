// Encuentra los ID de tickets, reembolsos y avisos que menciona un texto, para no entregar uno inventado por el modelo.

// "TIC-006", y también "tic 6" o con otro guion. Los ceros de la izquierda no cuentan.
const WITH_PREFIX = /(?<![\p{L}\p{N}])(TIC|REE)[\s\-\u2010-\u2015\u2212]?0*(\d+)(?!\d)/giu;

// Un número solo, después de "ID", "folio", "número", "#" o del nombre del registro: "ID del aviso: 3", "ticket número 7", "aviso 3".
// "El reembolso es 500" no cuenta: es un monto. Los avisos no llevan prefijo. No cuenta un número pegado a otra cosa, como un monto o una fecha, ni una cantidad, como "3 días".
const RECORD = "ticket|solicitud|reembolso|aviso";
const WITHOUT_PREFIX = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(ids?|folio|n[uú]mero|n[uú]m\\.|#)(?: del?(?: tu| su| este)? (?:${RECORD}))?[ :]*(?:(?:es|fue)[ :]*)?(?:el )?#?|(?:ticket|aviso) (?:(?:es|fue) (?:el )?)?#?|solicitud #?)` +
    "0*(\\d+)(?![\\p{L}\\p{N}]|[.,:/-]\\d)(?! (?:d[ií]as?|horas?|minutos?|semanas?|paquetes?|cajas?|env[ií]os?|pesos|mxn|kg|kilos?)(?!\\p{L}))",
  "giu",
);
// De qué se hablaba justo antes del número. "avisé" y "avisado" también son un aviso.
const TOPIC = /(?<!\p{L})(?:(ticket)|(solicitud|reembolso)|(avis(?:o|os|é|ado|amos))|(parada|envío|ruta|cliente|empleado|sección|teléfono))(?!\p{L})/giu;

function extractIds(original: string): Set<string> {
  // Sin el formato de Markdown ni las comillas, para que "**ID:** 3" se lea "ID: 3".
  const text = original.replace(/[*_`"“”«»()[\]]/g, "").replace(/[^\S\n]+/g, " ");
  const ids = new Set<string>();
  for (const [, prefix, number] of text.matchAll(WITH_PREFIX)) ids.add(`${prefix!.toUpperCase()}-${number!.padStart(3, "0")}`);
  for (const { 0: whole, 1: marker, 2: number, index } of text.matchAll(WITHOUT_PREFIX)) {
    const before = (text.slice(0, index) + whole).split(/\n|[.!?](?= )/).at(-1)!;
    const topics = [...before.matchAll(TOPIC)];
    const isId = /^(ids?|folio)$/i.test(marker ?? "");
    // Los demás registros siempre llevan prefijo: después de "ID", un número solo es de los nuestros.
    const [, ticket, refund, notice] = (isId ? topics.filter(([, , , , other]) => !other) : topics).at(-1) ?? [];
    if (ticket) ids.add(`TIC-${number!.padStart(3, "0")}`);
    else if (refund) ids.add(`REE-${number!.padStart(3, "0")}`);
    else if (notice || isId) ids.add(`aviso ${number}`);
  }
  return ids;
}

// Los ID que menciona la respuesta y que no aparecen en ninguno de los textos de "backing".
export function unbackedIds(response: string, backing: string[]): string[] {
  const known = new Set(backing.flatMap((text) => [...extractIds(text)]));
  return [...extractIds(response)].filter((id) => !known.has(id));
}
