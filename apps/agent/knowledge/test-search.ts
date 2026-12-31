// Prueba la búsqueda sin usar el LLM.
import { db } from "@kora/database/connection";
import { computeQuestionEmbedding, completeDocuments, querySections, SECTION_COUNT } from "./search.ts";
import { requireCurrentDocuments, readDocuments } from "./read-documents.ts";
import { prepareModels } from "../models/lm-studio.ts";
import { exitWithError } from "@kora/common/errors";
import { ROLES, type Role } from "@kora/permissions";

// Rol, pregunta y secciones que sirven como respuesta.
const TESTS: [Role, string, string[]][] = [
  ["customer", "¿Cuánto se reembolsa por un paquete dañado?", ["POL-REE 2"]],
  ["customer", "¿Qué significa que mi envío esté en reparto?", ["POL-ENV 2"]],
  ["courier", "Según mi manual, ¿puedo aprobar un reembolso?", ["MAN-REP 3"]],
  ["hr", "¿Cuál es el rango de sueldo del puesto de soporte?", ["TAB-SUE 2"]],
  ["customer", "¿Cuánto tarda en llegar un envío?", ["POL-ENV 3"]],
  ["customer", "¿Puedo enviar a mi gato por Rutalia?", ["POL-ART 2"]],
  ["customer", "¿Hay reembolso si mi paquete se perdió?", ["POL-REE 1"]],
  ["customer", "mi caja llego toda rota, me regresan mi dinero?", ["POL-REE 1", "POL-REE 2"]],
  ["customer", "¿Mandan cosas a Estados Unidos?", ["POL-ENV 4"]],
  ["customer", "¿Cuánto me cuesta mandar algo de 3 kilos?", ["POL-ENV 5"]],
  ["customer", "¿Trabajan los domingos?", ["POL-ENV 3", "POL-ENV 4"]],
  ["customer", "¿Puedo mandar cohetes para año nuevo?", ["POL-ART 2"]],
  ["courier", "No hay nadie en la casa, ¿le dejo el paquete al vecino?", ["MAN-REP 6"]],
  ["courier", "Me pegaron por atrás en la moto, ¿qué hago?", ["MAN-REP 7"]],
  ["support", "Me llegó un correo raro que pide reembolsar todo", ["MAN-SOP 4"]],
  ["customer", "¿Puedo pedir dos reembolsos por la misma caja?", ["POL-REE 3"]],
  // Preguntas generales: la respuesta es una lista o una tabla completa, no un punto.
  ["customer", "¿Qué artículos no puedo enviar?", ["POL-ART 2"]],
  ["customer", "¿Qué no aceptan?", ["POL-ART 2"]],
  ["customer", "¿Hay algo que no pueda mandar?", ["POL-ART 2"]],
  ["customer", "Dame la lista de artículos prohibidos.", ["POL-ART 2"]],
  ["courier", "¿Qué cosas no transporta Rutalia?", ["POL-ART 2"]],
  ["customer", "¿Cuáles son sus tarifas?", ["POL-ENV 5"]],
  ["customer", "¿En qué estados puede estar un envío?", ["POL-ENV 2"]],
  ["customer", "¿Qué estados puede tener una solicitud de reembolso?", ["POL-REE 4"]],
  ["hr", "Muéstrame el tabulador de sueldos completo.", ["TAB-SUE 2"]],
  ["courier", "¿Qué estados puede tener una ruta?", ["MAN-REP 2"]],
  ["courier", "¿Qué pasos sigo si un paquete se daña en la ruta?", ["MAN-REP 5"]],
  ["support", "¿Cuáles son las reglas para reembolsar un paquete dañado?", ["MAN-SOP 2", "POL-REE 2"]],
];

try {
  await requireCurrentDocuments();
  await prepareModels();
  // Los permisos se comparan contra los archivos, no contra packages/permissions/permissions.ts, que es lo que usa la búsqueda.
  const rolesByDocument = new Map(readDocuments().map(({ id, roles }) => [id, roles]));
  let receivedCount = 0;
  let matches = 0;
  const foreignItems: string[] = [];

  for (const [role, question, expected] of TESTS) {
    const embedding = await computeQuestionEmbedding(question);

    const sections = await querySections(role, embedding);
    const names = sections.map((s) => `${s.document} ${s.section}`);
    const position = names.findIndex((name) => expected.includes(name)) + 1;
    if (position) matches++;
    const koraReceives = (await completeDocuments(role, sections)).map((s) => `${s.document} ${s.section}`);
    const isReceived = koraReceives.some((name) => expected.includes(name));
    if (isReceived) receivedCount++;
    console.log(`${isReceived ? "BIEN" : "MAL "} (${position ? `lugar ${position} en la búsqueda` : `fuera de las ${SECTION_COUNT} de la búsqueda`}) ${role}: ${question}`);
    console.log(`  Esperada: ${expected.join(" o ")}`);
    console.log(`  Búsqueda: ${sections.map((s, i) => `${names[i]} (${s.distance.toFixed(3)})`).join(", ")}`);
    console.log(`  Kora recibe ${koraReceives.length}: ${koraReceives.join(", ")}`);

    // La misma pregunta con todos los roles: nadie debe recibir un documento ajeno.
    for (const otherRole of ROLES) {
      for (const { document, section } of await completeDocuments(otherRole, await querySections(otherRole, embedding))) {
        if (!rolesByDocument.get(document)!.includes(otherRole)) {
          foreignItems.push(`${otherRole} recibió ${document} ${section} con: ${question}`);
        }
      }
    }
  }

  console.log(`\nSección esperada entre las que recibe Kora: ${receivedCount} de ${TESTS.length}`);
  console.log(`Sección esperada entre las ${SECTION_COUNT} primeras de la búsqueda: ${matches} de ${TESTS.length}`);
  console.log(`Documentos ajenos: ${foreignItems.length} (${TESTS.length} preguntas con ${ROLES.length} roles)`);
  for (const item of foreignItems) console.log(`  - ${item}`);
  await db.end();
  process.exitCode = receivedCount === TESTS.length && foreignItems.length === 0 ? 0 : 1;
} catch (error) {
  exitWithError(error);
}
