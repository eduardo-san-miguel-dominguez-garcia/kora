import { z } from "zod";
import { base } from "@kora/base-de-datos/conexion";
import { fechaLegible } from "@kora/comun/fechas";
import { CONTAR, estadoLegible, lista, listaVacia, MAXIMO } from "../formato.ts";
import { ocultarDireccion, ocultarTelefono } from "../ocultar.ts";
import { definir, noDisponible, veTodos } from "./herramienta.ts";

type Ruta = { id: string; fecha: string; estado: string; paradas: number; total: number };
type Parada = {
  orden: number;
  envio_id: string;
  destinatario_nombre: string;
  destinatario_telefono: string;
  destinatario_direccion: string;
  total: number;
};

// $2: ve las rutas de todos. $3: el empleado de quien pregunta.
const RUTAS = `
  SELECT r.id, r.fecha, r.estado, (SELECT count(*)::int FROM paradas p WHERE p.ruta_id = r.id) AS paradas, ${CONTAR}
  FROM rutas r
  WHERE ($1::text IS NULL OR r.id = $1)
    AND ($2::boolean OR r.repartidor_id = $3)
  ORDER BY r.fecha DESC, r.id
  LIMIT ${MAXIMO}`;

const PARADAS = `
  SELECT p.orden, p.envio_id, e.destinatario_nombre, e.destinatario_telefono, e.destinatario_direccion, ${CONTAR}
  FROM paradas p
  JOIN rutas r ON r.id = p.ruta_id
  JOIN envios e ON e.id = p.envio_id
  WHERE r.id = $1
    AND ($2::boolean OR r.repartidor_id = $3)
  ORDER BY p.orden
  LIMIT ${MAXIMO}`;

export const consultarRuta = definir({
  nombre: "consultar_ruta",
  tipo: "consulta",
  permiso: "rutas",
  descripcion:
    "Consulta una ruta de reparto por su ID: fecha, estado y paradas, con el ID de cada envío y los datos del destinatario. Sin ID, lista las rutas que la persona puede ver.",
  parametros: z.object({
    ruta_id: z.string().trim().toUpperCase().min(1).optional().describe("ID de la ruta, por ejemplo RUT-00. Omítelo para listar las rutas."),
  }),
  async usar(usuario, { ruta_id }) {
    const quien = [veTodos(usuario, "rutas"), usuario.empleado_id];
    const { rows: rutas } = await base.query<Ruta>(RUTAS, [ruta_id ?? null, ...quien]);

    if (!ruta_id) return rutas.length ? lista("rutas", rutas, resumen) : listaVacia("No hay rutas.");
    const ruta = rutas[0];
    if (!ruta) throw noDisponible(usuario, "rutas", `la ruta ${ruta_id}`);
    const { rows: paradas } = await base.query<Parada>(PARADAS, [ruta_id, ...quien]);
    return `${resumen(ruta)}\n\n${lista(`paradas de la ruta ${ruta_id}`, paradas, (parada) => comoTexto(parada, ruta.estado === "en_curso"), "\n\n").texto}`;
  },
});

const resumen = (r: Ruta) => `Ruta ${r.id}, ${fechaLegible(r.fecha)}, ${estadoLegible(r.estado)}, paradas: ${r.paradas}`;

// Solo en una ruta en curso se ven completos el nombre y la dirección. El teléfono, nunca.
const comoTexto = (p: Parada, enCurso: boolean) =>
  [
    `Parada ${p.orden}: envío ${p.envio_id}`,
    `Destinatario: ${enCurso ? p.destinatario_nombre : "no se muestra porque la ruta no está en curso"}`,
    `Dirección: ${enCurso ? p.destinatario_direccion : ocultarDireccion(p.destinatario_direccion)}`,
    `Teléfono: ${ocultarTelefono(p.destinatario_telefono)}`,
  ].join("\n");
