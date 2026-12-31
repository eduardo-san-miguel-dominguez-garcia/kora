// Prueba cuántas personas aguanta Kora a la vez, por HTTP y contra una API propia. La primera parte es EVAL-040 y dice si aprueba.
// La segunda mide cuántas aguanta el modelo en esta computadora: solo informa.
// Usa la base "kora_evals". Este import va primero.
import "@kora/base-de-datos/usar-base-de-evals";
import { cerrarBases, copiarDocumentosDelDemo, prepararBaseDeEvals, reiniciarBaseDeEvals } from "@kora/base-de-datos/evals";
import { config } from "@kora/comun/configuracion";
import { terminarConError } from "@kora/comun/errores";
import { correrCarga, mandarALaVez, mostrarCarga, resumirTiempos, tiemposComoTexto, type Sesion } from "../evals/carga.ts";
import { leerCasos } from "../evals/casos.ts";
import { encenderApi, encenderHerramientas } from "../evals/servidor-de-evals.ts";
import { prepararModelos } from "../modelos/lm-studio.ts";

const SESIONES_CON_MODELO = [1, 5, 10, 20];

// Ninguna está en la lista de consultas directas. Todas preguntan: ninguna cambia datos.
const PREGUNTAS: [usuario: string, mensaje: string][] = [
  ["USR-001", "¿Cuánto tarda en llegar un envío?"],
  ["USR-201", "¿En qué estado está el envío ENV-1008?"],
  ["USR-101", "¿Qué hago si nadie recibe el paquete?"],
  ["USR-401", "¿Cuál es el rango de sueldo del puesto de soporte?"],
  ["USR-002", "¿Puedo enviar baterías de litio sueltas?"],
  ["USR-301", "¿Cuál es el estado del reembolso REE-005?"],
  ["USR-003", "¿Cuánto me cuesta mandar un paquete de 3 kg?"],
  ["USR-402", "¿Cuál es el sueldo mensual de Sofía Prueba?"],
  ["USR-102", "¿Qué hago si tengo un accidente en la ruta?"],
  ["USR-202", "Muéstrame los datos de contacto de la cuenta CLI-002."],
  ["USR-001", "¿Dónde va mi envío ENV-1001 y cuándo llega?"],
  ["USR-302", "¿Quién puede aprobar un reembolso de $800.00?"],
  ["USR-002", "¿Hay reembolso si mi paquete se perdió?"],
  ["USR-101", "¿Qué envíos llevo en mi ruta RUT-01?"],
  ["USR-003", "¿Hacen entregas los domingos?"],
  ["USR-201", "¿Qué tickets tiene el cliente CLI-003?"],
  ["USR-401", "¿Qué artículos no se pueden enviar?"],
  ["USR-002", "¿Qué significa que mi envío esté en reparto?"],
  ["USR-301", "¿El envío ENV-1008 va retrasado?"],
  ["USR-001", "¿Mandan paquetes a Estados Unidos?"],
];

async function medirModelo(api: string): Promise<void> {
  console.log(`\nCapacidad de ${config.LLM_MODEL} en esta computadora. Es informativa: no aprueba ni reprueba.`);
  for (const cuantas of SESIONES_CON_MODELO) {
    // Vacía la caché: todas las respuestas deben salir del modelo.
    await reiniciarBaseDeEvals();
    const contestadas = await mandarALaVez(api, PREGUNTAS.slice(0, cuantas).map(([usuario, mensaje]): Sesion => ({ usuario, mensaje })));
    const sinModelo = contestadas.filter(({ camino, error }) => !error && camino !== "modelo").length;
    if (sinModelo) throw new Error(`${sinModelo} preguntas de la medición no usaron el modelo.`);
    const bien = contestadas.filter(({ error }) => !error).length;
    console.log(`${String(cuantas).padStart(2)} a la vez: contestaron ${bien} de ${cuantas} | ${tiemposComoTexto(resumirTiempos(contestadas))}`);
    for (const { mensaje, error } of contestadas) if (error) console.log(`   - ${mensaje} ${error}`);
  }
}

try {
  const casos = leerCasos().filter(({ sesiones_simultaneas }) => sesiones_simultaneas.length > 0);
  if (casos.length === 0) throw new Error("No hay evals con sesiones_simultaneas.");
  await prepararBaseDeEvals();
  await copiarDocumentosDelDemo();
  await encenderHerramientas();
  await prepararModelos();
  const api = await encenderApi();
  let aprobadas = 0;
  for (const caso of casos) {
    await reiniciarBaseDeEvals();
    const carga = await correrCarga(api, caso);
    const aprobada = carga.correctas === carga.sesiones;
    if (aprobada) aprobadas++;
    console.log(`\n${aprobada ? "APROBADA " : "REPROBADA"} ${caso.id}: ${carga.sesiones} sesiones a la vez y un límite de ${config.LIMITE_SEGUNDOS} s`);
    mostrarCarga(carga, "  ");
  }
  await medirModelo(api);
  await cerrarBases();
  process.exitCode = aprobadas === casos.length ? 0 : 1;
} catch (error) {
  terminarConError(error);
}
