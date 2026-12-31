import pg from "pg";
import { config } from "@kora/comun/configuracion";

// Las fechas sin hora se leen como texto "2026-12-31". Convertidas a Date, la zona horaria podría moverlas un día.
pg.types.setTypeParser(pg.types.builtins.DATE, (texto) => texto);

export const conexion = {
  host: config.DB_HOST,
  port: config.DB_PORT,
  user: config.DB_USERNAME,
  password: config.DB_PASSWORD,
};

// No abre ninguna conexión hasta la primera consulta.
export const base = new pg.Pool({ ...conexion, database: config.DB_NAME });

// Todo o nada: si algo falla, no se guarda ningún cambio.
export async function enTransaccion<T>(hacer: (cliente: pg.PoolClient) => Promise<T>): Promise<T> {
  const cliente = await base.connect();
  try {
    await cliente.query("BEGIN");
    const resultado = await hacer(cliente);
    await cliente.query("COMMIT");
    return resultado;
  } catch (error) {
    await cliente.query("ROLLBACK");
    throw error;
  } finally {
    cliente.release();
  }
}

// Sin este manejador, una conexión inactiva que se corta tiraría el proceso.
base.on("error", (error) => console.error(`PostgreSQL: ${error.message}`));
