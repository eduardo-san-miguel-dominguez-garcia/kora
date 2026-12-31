import { base } from "./conexion.ts";
import type { Rol } from "@kora/permisos";

export type Usuario = {
  id: string;
  nombre: string;
  rol: Rol;
  // A quién corresponde en los datos. Con esto se limita cada consulta a "solo los suyos".
  cliente_id: string | null;
  empleado_id: string | null;
};

export async function listarUsuarios(): Promise<Pick<Usuario, "id" | "nombre" | "rol">[]> {
  const { rows } = await base.query("SELECT id, nombre, rol FROM usuarios ORDER BY id");
  return rows;
}

export async function buscarUsuario(id: string): Promise<Usuario | null> {
  const { rows } = await base.query<Usuario>(
    "SELECT id, nombre, rol, cliente_id, empleado_id FROM usuarios WHERE id = $1",
    [id],
  );
  return rows[0] ?? null;
}
