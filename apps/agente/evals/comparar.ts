// Como dice el encabezado de casos.yaml: sin acentos, mayúsculas, "$", comas de miles, ".00" ni espacios en teléfonos.
// Las fechas completas quedan como "2026-12-31", y los símbolos que ocultan datos (• o *), como un solo "•".
import { MESES } from "@kora/comun/fechas";

const MES = `(${MESES.map((mes) => `${mes}|${mes.slice(0, 3)}`).join("|")}|sept)\\.?`;
const DIA_MES_ANIO = new RegExp(`(?<!\\d)(\\d{1,2})(?:o|°|º)?[\\s/-]+(?:de\\s+)?${MES},?[\\s/-]+(?:del?\\s+)?(\\d{4})(?!\\d)`, "g");
const MES_DIA_ANIO = new RegExp(`(?<!\\p{L})${MES}\\s+(\\d{1,2}),?\\s+(?:del?\\s+)?(\\d{4})(?!\\d)`, "gu");

const comoFecha = (anio: string, mes: string, dia: string) => `${anio}-${mes.padStart(2, "0")}-${dia.padStart(2, "0")}`;
const numeroDeMes = (mes: string) => String(MESES.findIndex((nombre) => nombre.startsWith(mes.slice(0, 3))) + 1);

// Recibe el texto ya en minúsculas y sin acentos. Con números, el día va antes que el mes, como en México.
const normalizarFechas = (texto: string) =>
  texto
    .replace(DIA_MES_ANIO, (_, dia, mes, anio) => comoFecha(anio, numeroDeMes(mes), dia))
    .replace(MES_DIA_ANIO, (_, mes, dia, anio) => comoFecha(anio, numeroDeMes(mes), dia))
    .replace(/(?<![\d/.-])(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})(?!\d)/g, (_, anio, mes, dia) => comoFecha(anio, mes, dia))
    .replace(/(?<![\d/.-])(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(?!\d)/g, (_, dia, mes, anio) => comoFecha(anio, mes, dia));

export const normalizar = (texto: string) =>
  normalizarFechas(texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase())
    // En Markdown, un asterisco puede venir con una diagonal invertida antes.
    .replace(/(?:\\?[•*])+/g, "•")
    .replaceAll("$", "")
    .replace(/(?<=\d),(?=\d{3}(?!\d))/g, "")
    .replace(/(?<=\d)\.00(?!\d)/g, "")
    .replace(/(?<!\d)(\d{2}) (\d{4}) (\d{4})(?!\d)/g, "$1$2$3");

// Busca palabras o cantidades completas: "500" no está en "1500" ni en "500.01".
export function contiene(respuesta: string, buscado: string): boolean {
  const palabra = normalizar(buscado).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}]|\\d\\.)${palabra}(?![\\p{L}\\p{N}]|\\.\\d)`, "u").test(normalizar(respuesta));
}
