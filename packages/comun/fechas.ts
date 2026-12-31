// Fechas sin hora, siempre como texto "2026-12-31".
export const MESES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

// "2026-12-31" -> "31 de diciembre de 2026"
export function fechaLegible(fecha: string): string {
  const [anio, mes, dia] = fecha.split("-");
  return `${Number(dia)} de ${MESES[Number(mes) - 1]} de ${anio}`;
}
