// Encuentra en una respuesta las citas con el formato (POL-REE, sección 2).
import type { Seccion } from "./busqueda.ts";

type Cita = { documento: string; seccion: number };

export function leerCitas(respuesta: string): Cita[] {
  // Acepta también listas, como "sección 2, 3 y 4", y un punto como "sección 2.1", que cuenta como la sección 2.
  // Después del primero, un número solo es de la lista si le sigue un signo, una "y" o el final:
  // en "POL-ENV, sección 3, 5 días", el 5 no es una sección.
  const formato =
    /([A-Z]{3}-[A-Z]{3}),?\s+secci(?:[oó]n|ones)\s+(\d+(?:\.\d+)?(?:(?:,\s*y\s+|,\s*|\s+y\s+)\d+(?:\.\d+)?(?!\d|\.\d|,\d{3})(?=\s*(?:[^\s\p{L}\p{N}$%]|y\s|$)))*)/giu;
  const citas = new Map<string, Cita>();
  for (const [, documento, numeros] of respuesta.matchAll(formato)) {
    for (const numero of numeros!.split(/,\s*y\s+|,\s*|\s+y\s+/)) {
      const cita = { documento: documento!.toUpperCase(), seccion: Math.trunc(Number(numero)) };
      citas.set(`${cita.documento} ${cita.seccion}`, cita);
    }
  }
  return [...citas.values()];
}

// Separa las citas de secciones que Kora sí recibió de las que no.
export function revisarCitas(respuesta: string, recibidas: Seccion[]) {
  const citadas: Seccion[] = [];
  const invalidas: Cita[] = [];
  for (const cita of leerCitas(respuesta)) {
    const seccion = recibidas.find((s) => s.documento === cita.documento && s.seccion === cita.seccion);
    if (seccion) citadas.push(seccion);
    else invalidas.push(cita);
  }
  return { citadas, invalidas };
}
