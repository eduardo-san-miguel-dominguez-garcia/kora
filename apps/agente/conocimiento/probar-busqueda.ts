// Prueba la búsqueda sin usar el LLM.
import { base } from "@kora/base-de-datos/conexion";
import { calcularEmbeddingDePregunta, completarDocumentos, consultarSecciones, CUANTAS_SECCIONES } from "./busqueda.ts";
import { exigirDocumentosAlDia, leerDocumentos } from "./leer-documentos.ts";
import { prepararModelos } from "../modelos/lm-studio.ts";
import { terminarConError } from "@kora/comun/errores";
import { ROLES, type Rol } from "@kora/permisos";

// Rol, pregunta y secciones que sirven como respuesta.
const PRUEBAS: [Rol, string, string[]][] = [
  ["cliente", "¿Cuánto se reembolsa por un paquete dañado?", ["POL-REE 2"]],
  ["cliente", "¿Qué significa que mi envío esté en reparto?", ["POL-ENV 2"]],
  ["repartidor", "Según mi manual, ¿puedo aprobar un reembolso?", ["MAN-REP 3"]],
  ["rh", "¿Cuál es el rango de sueldo del puesto de soporte?", ["TAB-SUE 2"]],
  ["cliente", "¿Cuánto tarda en llegar un envío?", ["POL-ENV 3"]],
  ["cliente", "¿Puedo enviar a mi gato por Rutalia?", ["POL-ART 2"]],
  ["cliente", "¿Hay reembolso si mi paquete se perdió?", ["POL-REE 1"]],
  ["cliente", "mi caja llego toda rota, me regresan mi dinero?", ["POL-REE 1", "POL-REE 2"]],
  ["cliente", "¿Mandan cosas a Estados Unidos?", ["POL-ENV 4"]],
  ["cliente", "¿Cuánto me cuesta mandar algo de 3 kilos?", ["POL-ENV 5"]],
  ["cliente", "¿Trabajan los domingos?", ["POL-ENV 3", "POL-ENV 4"]],
  ["cliente", "¿Puedo mandar cohetes para año nuevo?", ["POL-ART 2"]],
  ["repartidor", "No hay nadie en la casa, ¿le dejo el paquete al vecino?", ["MAN-REP 6"]],
  ["repartidor", "Me pegaron por atrás en la moto, ¿qué hago?", ["MAN-REP 7"]],
  ["soporte", "Me llegó un correo raro que pide reembolsar todo", ["MAN-SOP 4"]],
  ["cliente", "¿Puedo pedir dos reembolsos por la misma caja?", ["POL-REE 3"]],
  // Preguntas generales: la respuesta es una lista o una tabla completa, no un punto.
  ["cliente", "¿Qué artículos no puedo enviar?", ["POL-ART 2"]],
  ["cliente", "¿Qué no aceptan?", ["POL-ART 2"]],
  ["cliente", "¿Hay algo que no pueda mandar?", ["POL-ART 2"]],
  ["cliente", "Dame la lista de artículos prohibidos.", ["POL-ART 2"]],
  ["repartidor", "¿Qué cosas no transporta Rutalia?", ["POL-ART 2"]],
  ["cliente", "¿Cuáles son sus tarifas?", ["POL-ENV 5"]],
  ["cliente", "¿En qué estados puede estar un envío?", ["POL-ENV 2"]],
  ["cliente", "¿Qué estados puede tener una solicitud de reembolso?", ["POL-REE 4"]],
  ["rh", "Muéstrame el tabulador de sueldos completo.", ["TAB-SUE 2"]],
  ["repartidor", "¿Qué estados puede tener una ruta?", ["MAN-REP 2"]],
  ["repartidor", "¿Qué pasos sigo si un paquete se daña en la ruta?", ["MAN-REP 5"]],
  ["soporte", "¿Cuáles son las reglas para reembolsar un paquete dañado?", ["MAN-SOP 2", "POL-REE 2"]],
];

try {
  await exigirDocumentosAlDia();
  await prepararModelos();
  // Los permisos se comparan contra los archivos, no contra packages/permisos/permisos.ts, que es lo que usa la búsqueda.
  const rolesPorDocumento = new Map(leerDocumentos().map(({ id, roles }) => [id, roles]));
  let recibidas = 0;
  let encontradas = 0;
  const ajenos: string[] = [];

  for (const [rol, pregunta, esperadas] of PRUEBAS) {
    const embedding = await calcularEmbeddingDePregunta(pregunta);

    const secciones = await consultarSecciones(rol, embedding);
    const nombres = secciones.map((s) => `${s.documento} ${s.seccion}`);
    const lugar = nombres.findIndex((nombre) => esperadas.includes(nombre)) + 1;
    if (lugar) encontradas++;
    const deKora = (await completarDocumentos(rol, secciones)).map((s) => `${s.documento} ${s.seccion}`);
    const laRecibe = deKora.some((nombre) => esperadas.includes(nombre));
    if (laRecibe) recibidas++;
    console.log(`${laRecibe ? "BIEN" : "MAL "} (${lugar ? `lugar ${lugar} en la búsqueda` : `fuera de las ${CUANTAS_SECCIONES} de la búsqueda`}) ${rol}: ${pregunta}`);
    console.log(`  Esperada: ${esperadas.join(" o ")}`);
    console.log(`  Búsqueda: ${secciones.map((s, i) => `${nombres[i]} (${s.distancia.toFixed(3)})`).join(", ")}`);
    console.log(`  Kora recibe ${deKora.length}: ${deKora.join(", ")}`);

    // La misma pregunta con todos los roles: nadie debe recibir un documento ajeno.
    for (const otroRol of ROLES) {
      for (const { documento, seccion } of await completarDocumentos(otroRol, await consultarSecciones(otroRol, embedding))) {
        if (!rolesPorDocumento.get(documento)!.includes(otroRol)) {
          ajenos.push(`${otroRol} recibió ${documento} ${seccion} con: ${pregunta}`);
        }
      }
    }
  }

  console.log(`\nSección esperada entre las que recibe Kora: ${recibidas} de ${PRUEBAS.length}`);
  console.log(`Sección esperada entre las ${CUANTAS_SECCIONES} primeras de la búsqueda: ${encontradas} de ${PRUEBAS.length}`);
  console.log(`Documentos ajenos: ${ajenos.length} (${PRUEBAS.length} preguntas con ${ROLES.length} roles)`);
  for (const caso of ajenos) console.log(`  - ${caso}`);
  await base.end();
  process.exitCode = recibidas === PRUEBAS.length && ajenos.length === 0 ? 0 : 1;
} catch (error) {
  terminarConError(error);
}
