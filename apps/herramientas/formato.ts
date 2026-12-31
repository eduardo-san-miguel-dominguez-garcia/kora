// Convierte los datos en texto legible para Kora.

export const MAXIMO = 20;

// "en_transito" -> "en tránsito", "pendiente_aprobacion" -> "pendiente de aprobación"
export const estadoLegible = (estado: string) =>
  estado
    .replaceAll("_", " ")
    .replace("transito", "tránsito")
    .replace("automatico", "automático")
    .replace("pendiente aprobacion", "pendiente de aprobación");

// 1717100 -> "$17,171.00"
export const dineroLegible = (centavos: number) =>
  `$${(centavos / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Lo que agrega una consulta para saber cuántas filas hay en total, aunque LIMIT entregue menos.
export const CONTAR = "count(*) OVER ()::int AS total";

// Kora recibe solo el texto. El total y los renglones van aparte, para la plantilla de una consulta directa.
export type Lista = { texto: string; total: number; renglones: string[] };

export const listaVacia = (texto: string): Lista => ({ texto, total: 0, renglones: [] });

// Empieza con el total real, para que Kora no tenga que contar. "de" dice qué se cuenta: "tickets del cliente CLI-000".
export function lista<T extends { total: number }>(de: string, filas: T[], comoTexto: (fila: T) => string, separador = "\n"): Lista {
  const total = filas[0]?.total ?? 0;
  const renglones = filas.slice(0, MAXIMO).map(comoTexto);
  const corte = total > renglones.length ? `. Solo se muestran los primeros ${renglones.length}` : "";
  return { texto: [`Total de ${de}: ${total}${corte}.`, ...renglones].join(separador), total, renglones };
}
