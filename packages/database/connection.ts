import pg from "pg";
import { config } from "@kora/common/config";

// Las fechas sin hora se leen como texto "2026-12-31". Convertidas a Date, la zona horaria podría moverlas un día.
pg.types.setTypeParser(pg.types.builtins.DATE, (text) => text);

export const connection = {
  host: config.DB_HOST,
  port: config.DB_PORT,
  user: config.DB_USERNAME,
  password: config.DB_PASSWORD,
};

// No abre ninguna conexión hasta la primera consulta.
export const db = new pg.Pool({ ...connection, database: config.DB_NAME });

// Todo o nada: si algo falla, no se guarda ningún cambio.
export async function inTransaction<T>(run: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

// Sin este manejador, una conexión inactiva que se corta tiraría el proceso.
db.on("error", (error) => console.error(`PostgreSQL: ${error.message}`));
