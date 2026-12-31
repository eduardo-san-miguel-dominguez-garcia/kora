// Preguntas de una lista fija que se contestan sin modelo: una herramienta de consulta y una plantilla.
import type { User } from "@kora/database/users";
import type { Role } from "@kora/permissions";
import { execute, emptyResult, type AgentResult } from "../agent/agent.ts";
import { connectTools } from "../tools/client.ts";
import { normalize } from "./normalize.ts";

type DirectQuery = {
  role: Role;
  questions: string[];
  tool: string;
  parameters: Record<string, unknown>;
  // Cómo empieza la respuesta, según cuántos resultados hay.
  none: string;
  one: string;
  many: (total: number) => string;
};

const QUERIES: DirectQuery[] = [
  {
    role: "customer",
    questions: ["¿Cuáles de mis envíos no se han entregado?", "¿Qué envíos no se me han entregado?", "¿Cuáles son mis envíos sin entregar?", "Muéstrame mis envíos sin entregar"],
    tool: "track_shipment",
    parameters: { undelivered: true },
    none: "No tienes envíos sin entregar.",
    one: "Tienes 1 envío sin entregar:",
    many: (total) => `Tienes ${total} envíos sin entregar:`,
  },
  {
    role: "customer",
    questions: ["¿Cuáles son mis envíos?", "¿Qué envíos tengo?", "Muéstrame mis envíos", "Muéstrame todos mis envíos"],
    tool: "track_shipment",
    parameters: {},
    none: "No tienes envíos registrados.",
    one: "Tienes 1 envío registrado:",
    many: (total) => `Tienes ${total} envíos registrados:`,
  },
  {
    role: "customer",
    questions: ["¿Cuáles son mis tickets?", "¿Qué tickets tengo?", "Muéstrame mis tickets", "Muéstrame todos mis tickets"],
    tool: "get_tickets",
    parameters: {},
    none: "No tienes tickets.",
    one: "Tienes 1 ticket:",
    many: (total) => `Tienes ${total} tickets:`,
  },
  {
    role: "customer",
    questions: ["¿Cuáles son mis reembolsos?", "¿Qué reembolsos tengo?", "Muéstrame mis reembolsos", "Muéstrame todos mis reembolsos"],
    tool: "get_refunds",
    parameters: {},
    none: "No tienes solicitudes de reembolso.",
    one: "Tienes 1 solicitud de reembolso:",
    many: (total) => `Tienes ${total} solicitudes de reembolso:`,
  },
  {
    role: "courier",
    questions: ["¿Cuáles son mis rutas?", "¿Qué rutas tengo?", "Muéstrame mis rutas", "Muéstrame todas mis rutas"],
    tool: "get_route",
    parameters: {},
    none: "No tienes rutas asignadas.",
    one: "Tienes 1 ruta asignada:",
    many: (total) => `Tienes ${total} rutas asignadas:`,
  },
  {
    role: "supervisor",
    questions: ["¿Qué reembolsos están pendientes de aprobar?", "¿Cuáles reembolsos están pendientes de aprobar?", "¿Qué solicitudes de reembolso están pendientes?", "Muéstrame los reembolsos pendientes de aprobar"],
    tool: "get_refunds",
    parameters: { status: "pending_approval" },
    none: "No hay solicitudes de reembolso pendientes de aprobar.",
    one: "Hay 1 solicitud de reembolso pendiente de aprobar:",
    many: (total) => `Hay ${total} solicitudes de reembolso pendientes de aprobar:`,
  },
];

const BY_QUESTION = new Map(QUERIES.flatMap((query) => query.questions.map((question) => [`${query.role} ${normalize(question)}`, query])));

export const findQuery = (role: Role, message: string) => BY_QUESTION.get(`${role} ${normalize(message)}`);

// Usa el servidor de herramientas con el usuario en el encabezado, igual que Kora: ahí se revisan los permisos.
export async function runDirectQuery(user: User, query: DirectQuery, timer: AbortSignal): Promise<AgentResult> {
  const result = emptyResult();
  try {
    const connection = await connectTools(user.id, true, timer);
    try {
      const { list } = await execute(connection, { id: "direct", name: query.tool, parameters: query.parameters }, result, new Map());
      if (!list) throw new Error("No se pudo hacer la consulta. Intenta de nuevo.");
      result.response = fillTemplate(query, list);
      result.citations = { cited: [], invalid: [] };
    } finally {
      await connection.close();
    }
  } catch (error) {
    result.error = error;
  }
  return result;
}

function fillTemplate({ none, one, many }: DirectQuery, { total, lines }: { total: number; lines: string[] }): string {
  if (total === 0) return none;
  const truncation = total > lines.length ? `\n\nSolo se muestran los primeros ${lines.length}.` : "";
  // Un asunto de ticket puede traer saltos de línea.
  return `${total === 1 ? one : many(total)}\n\n${lines.map((line) => `- ${line.replace(/\s+/g, " ")}`).join("\n")}${truncation}`;
}
