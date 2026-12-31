// Convierte el HTML de un correo en texto simple. Conserva también el texto oculto y el de los comentarios:
// Kora lo recibe, así que quien adjunta el correo debe poder verlo.
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const character = (code: number, original: string) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : original);

export const htmlToText = (html: string) =>
  html
    .replace(/<!--([\s\S]*?)-->/g, "\n$1\n")
    .replace(/<\/?(?:p|div|br|li|ul|ol|tr|table|h[1-6]|blockquote)(?=[\s/>])[^>]*>/gi, "\n")
    .replace(/<\/?[a-z][^>]*>/gi, "")
    .replace(/&(?:#x([\da-f]+)|#(\d+)|(amp|lt|gt|quot|apos|nbsp));/gi, (whole, hex, decimal, name) =>
      name ? ENTITIES[name.toLowerCase()]! : character(hex ? parseInt(hex, 16) : Number(decimal), whole),
    )
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
