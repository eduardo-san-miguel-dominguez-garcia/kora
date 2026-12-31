import { z } from "zod";
import { base } from "@kora/base-de-datos/conexion";
import { CONTAR, dineroLegible, lista, MAXIMO } from "../formato.ts";
import { ES_LA_PERSONA } from "./buscar-persona.ts";
import { definir, noDisponible, veTodos } from "./herramienta.ts";

type Sueldo = { id: string; nombre: string; puesto: string; sueldo_mensual_centavos: number; total: number };

// $2: ve la nómina de todos. $3: el empleado de quien pregunta.
const CONSULTA = `
  SELECT id, nombre, puesto, sueldo_mensual_centavos, ${CONTAR}
  FROM empleados
  WHERE ${ES_LA_PERSONA}
    AND ($2::boolean OR id = $3)
  ORDER BY nombre
  LIMIT ${MAXIMO}`;

export const consultarNomina = definir({
  nombre: "consultar_nomina",
  tipo: "consulta",
  permiso: "nomina",
  descripcion: "Consulta el puesto y el sueldo mensual bruto de un empleado.",
  parametros: z.object({
    empleado: z.string().trim().min(1).describe("ID del empleado, por ejemplo EMP-000, o su nombre."),
  }),
  async usar(usuario, { empleado }) {
    const { rows } = await base.query<Sueldo>(CONSULTA, [empleado, veTodos(usuario, "nomina"), usuario.empleado_id]);
    if (rows.length === 0) throw noDisponible(usuario, "nomina", `al empleado "${empleado}"`);
    return lista(`empleados que coinciden con "${empleado}"`, rows, (e) => `${e.nombre} (${e.id}), ${e.puesto}: sueldo mensual bruto de ${dineroLegible(e.sueldo_mensual_centavos)}`);
  },
});
