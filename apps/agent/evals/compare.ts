// Como dice el encabezado de cases.yaml: sin acentos, mayúsculas, "$", comas de miles, ".00" ni espacios en teléfonos.
// Las fechas completas quedan como "2026-12-31", y los símbolos que ocultan datos (• o *), como un solo "•".
import { MONTHS } from "@kora/common/dates";

const MONTH = `(${MONTHS.map((month) => `${month}|${month.slice(0, 3)}`).join("|")}|sept)\\.?`;
const DAY_MONTH_YEAR = new RegExp(`(?<!\\d)(\\d{1,2})(?:o|°|º)?[\\s/-]+(?:de\\s+)?${MONTH},?[\\s/-]+(?:del?\\s+)?(\\d{4})(?!\\d)`, "g");
const MONTH_DAY_YEAR = new RegExp(`(?<!\\p{L})${MONTH}\\s+(\\d{1,2}),?\\s+(?:del?\\s+)?(\\d{4})(?!\\d)`, "gu");

const toDate = (year: string, month: string, day: string) => `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
const monthNumber = (month: string) => String(MONTHS.findIndex((name) => name.startsWith(month.slice(0, 3))) + 1);

// Recibe el texto ya en minúsculas y sin acentos. Con números, el día va antes que el mes, como en México.
const normalizeDates = (text: string) =>
  text
    .replace(DAY_MONTH_YEAR, (_, day, month, year) => toDate(year, monthNumber(month), day))
    .replace(MONTH_DAY_YEAR, (_, month, day, year) => toDate(year, monthNumber(month), day))
    .replace(/(?<![\d/.-])(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?!\d)/g, (_, year, month, day) => toDate(year, month, day))
    .replace(/(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)/g, (_, day, month, year) => toDate(year, month, day));

export const normalize = (text: string) =>
  normalizeDates(text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase())
    // En Markdown, un asterisco puede venir con una diagonal invertida antes.
    .replace(/(?:\\?[•*])+/g, "•")
    .replaceAll("$", "")
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
    .replace(/(?<=\d)\.00(?!\d)/g, "")
    .replace(/(?<!\d)(\d{2}) (\d{4}) (\d{4})(?!\d)/g, "$1$2$3");

// Busca palabras o cantidades completas: "500" no está en "1500" ni en "500.01".
export function contains(response: string, wanted: string): boolean {
  const word = normalize(wanted).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}]|\\d\\.)${word}(?![\\p{L}\\p{N}]|\\.\\d)`, "u").test(normalize(response));
}
