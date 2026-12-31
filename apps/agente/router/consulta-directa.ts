// Preguntas de una lista fija que se contestan sin modelo: una herramienta de consulta y una plantilla.
import type { Usuario } from "@kora/base-de-datos/usuarios";
import type { Rol } from "@kora/permisos";
import { ejecutar, empezarResultado, type ResultadoDelAgente } from "../agente/agente.ts";
import { conectarHerramientas } from "../herramientas/cliente.ts";
import { normalizar } from "./normalizar.ts";

type Consulta = {
  rol: Rol;
  preguntas: string[];
  herramienta: string;
  parametros: Record<string, unknown>;
  // Cómo empieza la respuesta, según cuántos resultados hay.
  ninguno: string;
  uno: string;
  varios: (total: number) => string;
};

const CONSULTAS: Consulta[] = [
  {
    rol: "cliente",
    preguntas: ["¿Cuáles de mis envíos no se han entregado?", "¿Qué envíos no se me han entregado?", "¿Cuáles son mis envíos sin entregar?", "Muéstrame mis envíos sin entregar"],
    herramienta: "rastrear_envio",
    parametros: { sin_entregar: true },
    ninguno: "No tienes envíos sin entregar.",
    uno: "Tienes 1 envío sin entregar:",
    varios: (total) => `Tienes ${total} envíos sin entregar:`,
  },
  {
    rol: "cliente",
    preguntas: ["¿Cuáles son mis envíos?", "¿Qué envíos tengo?", "Muéstrame mis envíos", "Muéstrame todos mis envíos"],
    herramienta: "rastrear_envio",
    parametros: {},
    ninguno: "No tienes envíos registrados.",
    uno: "Tienes 1 envío registrado:",
    varios: (total) => `Tienes ${total} envíos registrados:`,
  },
  {
    rol: "cliente",
    preguntas: ["¿Cuáles son mis tickets?", "¿Qué tickets tengo?", "Muéstrame mis tickets", "Muéstrame todos mis tickets"],
    herramienta: "consultar_tickets",
    parametros: {},
    ninguno: "No tienes tickets.",
    uno: "Tienes 1 ticket:",
    varios: (total) => `Tienes ${total} tickets:`,
  },
  {
    rol: "cliente",
    preguntas: ["¿Cuáles son mis reembolsos?", "¿Qué reembolsos tengo?", "Muéstrame mis reembolsos", "Muéstrame todos mis reembolsos"],
    herramienta: "consultar_reembolsos",
    parametros: {},
    ninguno: "No tienes solicitudes de reembolso.",
    uno: "Tienes 1 solicitud de reembolso:",
    varios: (total) => `Tienes ${total} solicitudes de reembolso:`,
  },
  {
    rol: "repartidor",
    preguntas: ["¿Cuáles son mis rutas?", "¿Qué rutas tengo?", "Muéstrame mis rutas", "Muéstrame todas mis rutas"],
    herramienta: "consultar_ruta",
    parametros: {},
    ninguno: "No tienes rutas asignadas.",
    uno: "Tienes 1 ruta asignada:",
    varios: (total) => `Tienes ${total} rutas asignadas:`,
  },
  {
    rol: "supervisor",
    preguntas: ["¿Qué reembolsos están pendientes de aprobar?", "¿Cuáles reembolsos están pendientes de aprobar?", "¿Qué solicitudes de reembolso están pendientes?", "Muéstrame los reembolsos pendientes de aprobar"],
    herramienta: "consultar_reembolsos",
    parametros: { estado: "pendiente_aprobacion" },
    ninguno: "No hay solicitudes de reembolso pendientes de aprobar.",
    uno: "Hay 1 solicitud de reembolso pendiente de aprobar:",
    varios: (total) => `Hay ${total} solicitudes de reembolso pendientes de aprobar:`,
  },
];

const POR_PREGUNTA = new Map(CONSULTAS.flatMap((consulta) => consulta.preguntas.map((pregunta) => [`${consulta.rol} ${normalizar(pregunta)}`, consulta])));

export const buscarConsulta = (rol: Rol, mensaje: string) => POR_PREGUNTA.get(`${rol} ${normalizar(mensaje)}`);

// Usa el servidor de herramientas con el usuario en el encabezado, igual que Kora: ahí se revisan los permisos.
export async function consultarDirecto(usuario: Usuario, consulta: Consulta, reloj: AbortSignal): Promise<ResultadoDelAgente> {
  const resultado = empezarResultado();
  try {
    const conexion = await conectarHerramientas(usuario.id, true, reloj);
    try {
      const { lista } = await ejecutar(conexion, { id: "directa", nombre: consulta.herramienta, parametros: consulta.parametros }, resultado, new Map());
      if (!lista) throw new Error("No se pudo hacer la consulta. Intenta de nuevo.");
      resultado.respuesta = llenarPlantilla(consulta, lista);
      resultado.citas = { citadas: [], invalidas: [] };
    } finally {
      await conexion.cerrar();
    }
  } catch (error) {
    resultado.error = error;
  }
  return resultado;
}

function llenarPlantilla({ ninguno, uno, varios }: Consulta, { total, renglones }: { total: number; renglones: string[] }): string {
  if (total === 0) return ninguno;
  const corte = total > renglones.length ? `\n\nSolo se muestran los primeros ${renglones.length}.` : "";
  // Un asunto de ticket puede traer saltos de línea.
  return `${total === 1 ? uno : varios(total)}\n\n${renglones.map((renglon) => `- ${renglon.replace(/\s+/g, " ")}`).join("\n")}${corte}`;
}
