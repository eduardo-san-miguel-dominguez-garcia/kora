import { db } from "./connection.ts";
import type { Role } from "@kora/permissions";

export type User = {
  id: string;
  name: string;
  role: Role;
  // A quién corresponde en los datos. Con esto se limita cada consulta a "solo los suyos".
  customer_id: string | null;
  employee_id: string | null;
};

export async function listUsers(): Promise<Pick<User, "id" | "name" | "role">[]> {
  const { rows } = await db.query("SELECT id, name, role FROM users ORDER BY id");
  return rows;
}

export async function findUser(id: string): Promise<User | null> {
  const { rows } = await db.query<User>(
    "SELECT id, name, role, customer_id, employee_id FROM users WHERE id = $1",
    [id],
  );
  return rows[0] ?? null;
}
