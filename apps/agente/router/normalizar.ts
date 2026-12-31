// Deja igual dos preguntas que solo cambian en mayúsculas, acentos, espacios repetidos o signos de apertura y cierre.
// Conserva la ñ y los números con sus puntos, comas y signos: "$500.01" no es "$50001".
export const normalizar = (texto: string) =>
  texto
    // La ñ queda en una sola pieza, así que no pierde su tilde junto con los acentos.
    .normalize("NFD")
    .replace(/n\u0303/gi, "ñ")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    // Un signo se cambia por un espacio para no pegar lo que separaba.
    .replace(/[¿?¡!]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
