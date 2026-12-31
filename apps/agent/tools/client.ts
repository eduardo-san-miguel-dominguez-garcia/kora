// Habla con el servidor MCP de apps/tools en nombre de un usuario.
import { z } from "zod";
import { Client, ProtocolError, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { listUsers } from "@kora/database/users";
import { config } from "@kora/common/config";
import { errorText } from "@kora/common/errors";
import { fingerprint } from "@kora/common/fingerprint";
import { ROLES } from "@kora/permissions";
import { TimeExceeded } from "../agent/limits.ts";

const TIMEOUT_MS = 10_000;

export type Tool = { name: string; description: string; parameters: Record<string, unknown>; readOnly: boolean };
// "confirmation" solo viene en las acciones: cómo quedó y con qué registro. "list", en las consultas que devuelven una.
export type ToolResult = { text: string; rejected: boolean; confirmation?: Confirmation; list?: ListResult };

const confirmationSchema = z.object({ status: z.enum(["approved", "pending", "rejected", "done", "not_done"]), id: z.string().nullable() });
type Confirmation = z.infer<typeof confirmationSchema>;
export type ActionStatus = Confirmation["status"];
const listSchema = z.object({ total: z.number(), lines: z.array(z.string()) });
type ListResult = z.infer<typeof listSchema>;

export class ToolsUnavailable extends Error {
  constructor(cause: unknown) {
    super(`El servidor de herramientas no respondió en ${config.TOOLS_URL} (${errorText(cause)}). Enciéndelo con "pnpm dev".`);
  }
}

// Con "readOnlyMode" no se ofrecen las acciones y, si el modelo pide una, se rechaza aquí sin llegar al servidor.
// El usuario va en el encabezado, puesto aquí por el backend. El modelo no lo ve ni lo puede cambiar.
// Al terminar el tiempo de "timer" se cancela una consulta, pero una acción se deja terminar.
export async function connectTools(userId: string, readOnlyMode = false, timer?: AbortSignal) {
  const client = new Client(
    { name: "kora-agent", version: "0.9.0" },
    { versionNegotiation: { mode: "auto", probe: { timeoutMs: TIMEOUT_MS } } },
  );
  const transport = new StreamableHTTPClientTransport(new URL(config.TOOLS_URL), {
    requestInit: { headers: { "x-user-id": userId } },
  });
  const options = { timeout: TIMEOUT_MS, signal: timer };

  try {
    await client.connect(transport, options);
    const { tools: offered } = await client.listTools(undefined, options);
    const tools = offered
      .map(
        ({ name, description, inputSchema, annotations }): Tool => ({
          name,
          description: description ?? "",
          parameters: inputSchema,
          // Si el servidor no lo aclara, se trata como una acción.
          readOnly: annotations?.readOnlyHint === true,
        }),
      )
      .filter(({ readOnly }) => readOnly || !readOnlyMode);
    return {
      tools,
      async call(name: string, parameters: Record<string, unknown>): Promise<ToolResult> {
        if (readOnlyMode && !tools.some((tool) => tool.name === name)) {
          return { text: "Con un correo adjunto solo hay herramientas de consulta. Para una acción, la persona debe pedirla en otro mensaje, sin el correo.", rejected: true };
        }
        const isQuery = tools.some((tool) => tool.name === name && tool.readOnly);
        try {
          const { content, isError, structuredContent } = await client.callTool({ name, arguments: parameters }, isQuery ? options : { timeout: TIMEOUT_MS });
          const text = content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
          return {
            text,
            rejected: isError === true,
            confirmation: confirmationSchema.safeParse(structuredContent).data,
            list: listSchema.safeParse(structuredContent).data,
          };
        } catch (error) {
          if (isQuery && timer?.aborted) throw new TimeExceeded();
          // El servidor contestó que no: por ejemplo, el modelo pidió una herramienta que no es de su rol.
          if (error instanceof ProtocolError) return { text: `La herramienta ${name} no está disponible.`, rejected: true };
          throw new ToolsUnavailable(error);
        }
      },
      close: () => client.close(),
    };
  } catch (error) {
    await client.close().catch(() => {});
    if (timer?.aborted) throw new TimeExceeded();
    throw new ToolsUnavailable(error);
  }
}

// Cambia si cambian los nombres, descripciones o parámetros de las herramientas, si son consulta o acción, o qué rol ve cada una.
export async function toolsFingerprint(): Promise<string> {
  const users = await listUsers();
  const byRole = [];
  for (const role of ROLES) {
    const user = users.find((u) => u.role === role);
    if (!user) throw new Error(`No hay un usuario con el rol ${role}. Corre "pnpm db:create".`);
    const { tools, close } = await connectTools(user.id);
    await close();
    byRole.push([role, tools]);
  }
  return fingerprint(JSON.stringify(byRole));
}

// "pnpm dev" enciende el agente y las herramientas a la vez, así que el agente les da unos segundos.
export async function waitForTools(seconds: number): Promise<void> {
  const deadline = Date.now() + seconds * 1000;
  while (true) {
    try {
      await toolsFingerprint();
      return;
    } catch (error) {
      if (!(error instanceof ToolsUnavailable) || Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}
