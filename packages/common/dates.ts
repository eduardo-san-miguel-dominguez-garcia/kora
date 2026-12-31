// Fechas sin hora, siempre como texto "2026-12-31".
export const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

// "2026-12-31" -> "31 de diciembre de 2026"
export function formatDate(date: string): string {
  const [year, month, day] = date.split("-");
  return `${Number(day)} de ${MONTHS[Number(month) - 1]} de ${year}`;
}
