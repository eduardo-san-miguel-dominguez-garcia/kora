// La base "kora_evals": la usan las evals y "pnpm herramientas:probar", que crean y cambian datos.
import { BASE_DE_EVALS, BASE_DEL_DEMO } from "./usar-base-de-evals.ts";
import pg from "pg";
import { config } from "@kora/comun/configuracion";
import { base, conexion, enTransaccion } from "./conexion.ts";
import { crearBaseSiNoExiste, crearTablas, reiniciarDatos } from "./tablas.ts";

// Un número cualquiera, igual para todos: PostgreSQL solo se lo presta a un proceso a la vez.
const CANDADO = 7001;

// La del demo. Solo se usa para copiar los documentos y para guardar el resultado de las evaluaciones.
export const baseDelDemo = new pg.Pool({ ...conexion, database: BASE_DEL_DEMO });

let soltarCandado = () => {};

// Deja "kora_evals" con sus tablas y los datos originales. El candado se suelta solo al cerrar el proceso.
export async function prepararBaseDeEvals(): Promise<void> {
  exigirBaseDeEvals();
  await crearBaseSiNoExiste();
  const cliente = await base.connect();
  const { rows } = await cliente.query<{ libre: boolean }>("SELECT pg_try_advisory_lock($1) AS libre", [CANDADO]);
  if (!rows[0]!.libre) throw new Error(`Otra prueba está usando la base "${BASE_DE_EVALS}". Espera a que termine.`);
  soltarCandado = () => cliente.release(true);
  await enTransaccion(crearTablas);
  await reiniciarBaseDeEvals();
}

export async function reiniciarBaseDeEvals(): Promise<void> {
  exigirBaseDeEvals();
  await enTransaccion(reiniciarDatos);
}

// Copia los documentos ya cargados en el demo, con sus vectores, para no calcularlos otra vez.
export async function copiarDocumentosDelDemo(): Promise<void> {
  exigirBaseDeEvals();
  const { rows } = await baseDelDemo.query<{ puntos: string }>("SELECT coalesce(json_agg(p), '[]')::text AS puntos FROM puntos p");
  await enTransaccion(async (cliente) => {
    await cliente.query("DELETE FROM puntos");
    await cliente.query("INSERT INTO puntos SELECT * FROM json_populate_recordset(NULL::puntos, $1)", [rows[0]!.puntos]);
  });
}

export async function cerrarBases(): Promise<void> {
  soltarCandado();
  await Promise.all([base.end(), baseDelDemo.end()]);
}

// Estas funciones borran datos: nunca deben correr en la base del demo.
function exigirBaseDeEvals(): void {
  if (config.DB_NAME !== BASE_DE_EVALS) {
    throw new Error(`Esto solo puede usar la base "${BASE_DE_EVALS}". Importa usar-base-de-evals.ts antes que nada.`);
  }
}
