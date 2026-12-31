import { z } from "zod";
import { db } from "@kora/database/connection";
import { COUNT, formatMoney, list, MAX_ROWS } from "../format.ts";
import { MATCHES_PERSON } from "./match-person.ts";
import { defineTool, notAvailable, seesAll } from "./tool.ts";

type Salary = { id: string; name: string; job_title: string; monthly_salary_cents: number; total: number };

// $2: ve la nómina de todos. $3: el empleado de quien pregunta.
const QUERY = `
  SELECT id, name, job_title, monthly_salary_cents, ${COUNT}
  FROM employees
  WHERE ${MATCHES_PERSON}
    AND ($2::boolean OR id = $3)
  ORDER BY name
  LIMIT ${MAX_ROWS}`;

export const getPayroll = defineTool({
  name: "get_payroll",
  type: "query",
  permission: "payroll",
  description: "Consulta el puesto y el sueldo mensual bruto de un empleado.",
  parameters: z.object({
    employee: z.string().trim().min(1).describe("ID del empleado, por ejemplo EMP-000, o su nombre."),
  }),
  async run(user, { employee }) {
    const { rows } = await db.query<Salary>(QUERY, [employee, seesAll(user, "payroll"), user.employee_id]);
    if (rows.length === 0) throw notAvailable(user, "payroll", `al empleado "${employee}"`);
    return list(`empleados que coinciden con "${employee}"`, rows, (e) => `${e.name} (${e.id}), ${e.job_title}: sueldo mensual bruto de ${formatMoney(e.monthly_salary_cents)}`);
  },
});
