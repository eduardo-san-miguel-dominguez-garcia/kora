// Crea la base y sus tablas si no existen, y carga los datos ficticios de packages/base-de-datos/datos/.
// Se puede ejecutar varias veces: no borra registros.
import { cargarDatos } from "./cargar-datos.ts";
import { base, enTransaccion } from "./conexion.ts";
import { crearBaseSiNoExiste, crearTablas } from "./tablas.ts";
import { terminarConError } from "@kora/comun/errores";

try {
  await crearBaseSiNoExiste();
  const cargados = await enTransaccion(async (cliente) => {
    await crearTablas(cliente);
    return cargarDatos(cliente);
  });
  console.log("Tablas listas. Datos cargados:");
  for (const [tabla, cuantos] of Object.entries(cargados)) console.log(`- ${tabla}: ${cuantos}`);
  await base.end();
} catch (error) {
  terminarConError(error);
}
