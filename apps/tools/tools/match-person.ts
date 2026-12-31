// Condición SQL para buscar a una persona por su ID o por una parte de su nombre, sin contar acentos ni mayúsculas.
const withoutAccents = (sql: string) => `translate(lower(${sql}), 'áéíóúüñ', 'aeiouun')`;

export const MATCHES_PERSON = `(id = upper($1) OR strpos(${withoutAccents("name")}, ${withoutAccents("$1")}) > 0)`;
