// Encuentra los ID de tickets, reembolsos y avisos que menciona un texto, para no entregar uno inventado por el modelo.

// "TIC-006", y también "tic 6" o con otro guion. Los ceros de la izquierda no cuentan.
const CON_PREFIJO = /(?<![\p{L}\p{N}])(TIC|REE)[\s\-\u2010-\u2015\u2212]?0*(\d+)(?!\d)/giu;

// Un número solo, después de "ID", "folio", "número", "#" o del nombre del registro: "ID del aviso: 3", "ticket número 7", "aviso 3".
// "El reembolso es 500" no cuenta: es un monto. Los avisos no llevan prefijo. No cuenta un número pegado a otra cosa, como un monto o una fecha, ni una cantidad, como "3 días".
const REGISTRO = "ticket|solicitud|reembolso|aviso";
const SIN_PREFIJO = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(ids?|folio|n[uú]mero|n[uú]m\\.|#)(?: del?(?: tu| su| este)? (?:${REGISTRO}))?[ :]*(?:(?:es|fue)[ :]*)?(?:el )?#?|(?:ticket|aviso) (?:(?:es|fue) (?:el )?)?#?|solicitud #?)` +
    "0*(\\d+)(?![\\p{L}\\p{N}]|[.,:/-]\\d)(?! (?:d[ií]as?|horas?|minutos?|semanas?|paquetes?|cajas?|env[ií]os?|pesos|mxn|kg|kilos?)(?!\\p{L}))",
  "giu",
);
// De qué se hablaba justo antes del número. "avisé" y "avisado" también son un aviso.
const TEMA = /(?<!\p{L})(?:(ticket)|(solicitud|reembolso)|(avis(?:o|os|é|ado|amos))|(parada|envío|ruta|cliente|empleado|sección|teléfono))(?!\p{L})/giu;

function extraerIds(original: string): Set<string> {
  // Sin el formato de Markdown ni las comillas, para que "**ID:** 3" se lea "ID: 3".
  const texto = original.replace(/[*_`"“”«»()[\]]/g, "").replace(/[^\S\n]+/g, " ");
  const ids = new Set<string>();
  for (const [, prefijo, numero] of texto.matchAll(CON_PREFIJO)) ids.add(`${prefijo!.toUpperCase()}-${numero!.padStart(3, "0")}`);
  for (const { 0: todo, 1: marca, 2: numero, index } of texto.matchAll(SIN_PREFIJO)) {
    const antes = (texto.slice(0, index) + todo).split(/\n|[.!?](?= )/).at(-1)!;
    const temas = [...antes.matchAll(TEMA)];
    const esId = /^(ids?|folio)$/i.test(marca ?? "");
    // Los demás registros siempre llevan prefijo: después de "ID", un número solo es de los nuestros.
    const [, ticket, reembolso, aviso] = (esId ? temas.filter(([, , , , otro]) => !otro) : temas).at(-1) ?? [];
    if (ticket) ids.add(`TIC-${numero!.padStart(3, "0")}`);
    else if (reembolso) ids.add(`REE-${numero!.padStart(3, "0")}`);
    else if (aviso || esId) ids.add(`aviso ${numero}`);
  }
  return ids;
}

// Los ID que menciona la respuesta y que no aparecen en ninguno de los textos de "respaldo".
export function idsSinRespaldo(respuesta: string, respaldo: string[]): string[] {
  const conocidos = new Set(respaldo.flatMap((texto) => [...extraerIds(texto)]));
  return [...extraerIds(respuesta)].filter((id) => !conocidos.has(id));
}
