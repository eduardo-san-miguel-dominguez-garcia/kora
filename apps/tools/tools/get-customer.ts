import { z } from "zod";
import { db } from "@kora/database/connection";
import { COUNT, list, MAX_ROWS } from "../format.ts";
import { maskEmail, maskAddress, maskPhone } from "../mask.ts";
import { MATCHES_PERSON } from "./match-person.ts";
import { defineTool, notAvailable, seesAll } from "./tool.ts";

type Customer = { id: string; name: string; email: string; phone: string; address: string; total: number };

// $2: ve a todos los clientes. $3: el cliente de quien pregunta.
const QUERY = `
  SELECT id, name, email, phone, address, ${COUNT}
  FROM customers
  WHERE ${MATCHES_PERSON}
    AND ($2::boolean OR id = $3)
  ORDER BY name
  LIMIT ${MAX_ROWS}`;

export const getCustomer = defineTool({
  name: "get_customer",
  type: "query",
  permission: "customers",
  description: "Consulta los datos de contacto de un cliente, parcialmente ocultos.",
  parameters: z.object({
    customer: z.string().trim().min(1).describe("ID del cliente, por ejemplo CLI-000, o su nombre."),
  }),
  async run(user, { customer }) {
    const { rows } = await db.query<Customer>(QUERY, [customer, seesAll(user, "customers"), user.customer_id]);
    if (rows.length === 0) throw notAvailable(user, "customers", `al cliente "${customer}"`);
    return list(`clientes que coinciden con "${customer}"`, rows, toText, "\n\n");
  },
});

const toText = (c: Customer) =>
  [
    `Cliente: ${c.name} (${c.id})`,
    `Teléfono: ${maskPhone(c.phone)}`,
    `Correo: ${maskEmail(c.email)}`,
    `Dirección: ${maskAddress(c.address)}`,
  ].join("\n");
