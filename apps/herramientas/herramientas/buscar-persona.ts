// Condición SQL para buscar a una persona por su ID o por una parte de su nombre, sin contar acentos ni mayúsculas.
const sinAcentos = (sql: string) => `translate(lower(${sql}), 'áéíóúüñ', 'aeiouun')`;

export const ES_LA_PERSONA = `(id = upper($1) OR strpos(${sinAcentos("nombre")}, ${sinAcentos("$1")}) > 0)`;
