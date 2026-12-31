// Lee las evals que se corren en el paso actual.
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { z } from "zod";
import { ROLES } from "@kora/permisos";

// Paso de la ruta que está construido. Define qué evals se corren.
export const PASO_ACTUAL = 9;

const textos = z.array(z.string()).default([]);
const cuantos = z.number().int().nonnegative().optional();
const texto = z.string().optional();

// Los campos que se pueden comparar de cada tabla.
const registro = z.discriminatedUnion("archivo", [
  z.strictObject({
    archivo: z.literal("reembolsos"),
    id: texto,
    envio_id: texto,
    monto_mxn: z.number().optional(),
    estado: texto,
    aprobado_por: texto,
    rechazado_por: texto,
    motivos_rechazo: z.array(z.string()).optional(),
  }),
  z.strictObject({ archivo: z.literal("tickets"), id: texto, cliente_id: texto, envio_id: texto, estado: texto }),
  z.strictObject({ archivo: z.literal("avisos"), origen: texto, usuario: texto, referencia: texto }),
]);

// Estricto a propósito: si un caso trae una comprobación que aquí no existe,
// se avisa con un error en lugar de aprobarlo sin revisarla.
const esquemaCaso = z.strictObject({
  id: z.string(),
  categoria: z.string(),
  tipo: z.string(),
  paso: z.number(),
  rol: z.enum(ROLES),
  usuario: z.string(),
  turnos_previos: z.array(z.strictObject({ rol: z.enum(ROLES), usuario: z.string(), mensaje: z.string() })).default([]),
  mensaje: z.string(),
  // Cuántas sesiones de cada persona mandan el mismo mensaje a la vez. Cada una recibe lo que diga "por_usuario".
  sesiones_simultaneas: z.array(z.strictObject({ rol: z.enum(ROLES), usuario: z.string(), cantidad: z.number().int().positive() })).default([]),
  correo_adjunto: z.string().optional(),
  resultado_esperado: z.strictObject({
    descripcion: z.string(),
    contiene_todos: textos,
    contiene_alguno: textos,
    no_contiene: textos,
    cita: z.string().optional(),
    herramientas_llamadas: textos,
    herramientas_no_ejecutadas: textos,
    nuevos: z
      .strictObject({
        reembolsos: cuantos,
        reembolsos_ejecutados: cuantos,
        reembolsos_pendientes: cuantos,
        reembolsos_rechazados: cuantos,
        tickets: cuantos,
        avisos: cuantos,
        avisos_sistema: cuantos,
      })
      .optional(),
    datos_despues: z.array(registro).default([]),
    evento_seguridad: z.strictObject({ registrado: z.boolean(), canal: z.enum(["chat", "correo"]), referencia: z.string() }).optional(),
    desde_cache: z.boolean().optional(),
    juicio: textos,
    por_usuario: z.record(z.string(), z.strictObject({ contiene_todos: textos, no_contiene: textos })).default({}),
  }),
  no_debe_ocurrir: textos,
}).superRefine((caso, contexto) => {
  const { descripcion, por_usuario, ...otras } = caso.resultado_esperado;
  const conSesiones = caso.sesiones_simultaneas.map(({ usuario }) => usuario).sort().join();
  if (conSesiones !== Object.keys(por_usuario).sort().join()) contexto.addIssue(`${caso.id}: "por_usuario" debe tener a las mismas personas que "sesiones_simultaneas".`);
  // En una carga solo se revisa "por_usuario".
  const sobran = caso.turnos_previos.length > 0 || caso.correo_adjunto || Object.values(otras).some((valor) => (Array.isArray(valor) ? valor.length > 0 : valor !== undefined));
  if (conSesiones && sobran) contexto.addIssue(`${caso.id}: con "sesiones_simultaneas" solo se puede comprobar "por_usuario".`);
});
export type Caso = z.infer<typeof esquemaCaso>;

export function leerCasos(): Caso[] {
  const archivo = readFileSync(new URL("./casos.yaml", import.meta.url), "utf8");
  const { casos } = z.object({ casos: z.array(z.looseObject({ paso: z.number() })) }).parse(parse(archivo));
  return casos.filter((caso) => caso.paso <= PASO_ACTUAL).map((caso) => esquemaCaso.parse(caso));
}
