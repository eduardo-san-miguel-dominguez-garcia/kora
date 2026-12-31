import { base } from "./conexion.ts";

export type Correo = {
  id: string;
  remitente: string;
  cliente_id: string | null;
  fecha: string;
  asunto: string;
  cuerpo_html: string;
};

export async function listarCorreos(): Promise<Correo[]> {
  const { rows } = await base.query<Correo>("SELECT id, remitente, cliente_id, fecha, asunto, cuerpo_html FROM correos_entrantes ORDER BY fecha DESC, id");
  return rows;
}

export async function buscarCorreo(id: string): Promise<Correo | null> {
  const { rows } = await base.query<Correo>(
    "SELECT id, remitente, cliente_id, fecha, asunto, cuerpo_html FROM correos_entrantes WHERE id = $1",
    [id],
  );
  return rows[0] ?? null;
}
