// El servidor MCP: recibe al usuario en x-user-id y le ofrece solo las herramientas de su rol.
import express, { type ErrorRequestHandler } from "express";
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { findUser, type User } from "@kora/database/users";
import { errorText } from "@kora/common/errors";
import { execute, toolsFor } from "./tools/index.ts";
import { Rejection } from "./tools/tool.ts";

function buildMcpServer(user: User): McpServer {
  const server = new McpServer({ name: "kora-tools", version: "0.9.0" });
  for (const tool of toolsFor(user)) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.parameters,
        annotations: { readOnlyHint: tool.type === "query" },
      },
      async (parameters) => {
        try {
          const result = await execute(tool, user, parameters);
          if (typeof result === "string") return { content: [{ type: "text", text: result }] };
          // Kora solo recibe el texto. Lo demás es para "actions", la confirmación que devuelve la API, o para las consultas directas.
          const { text, ...data } = result;
          return { content: [{ type: "text", text }], structuredContent: data };
        } catch (error) {
          // Un rechazo se le explica a Kora. Los detalles de una falla interna se quedan en la consola.
          if (!(error instanceof Rejection)) console.error(`${tool.name}: ${errorText(error)}`);
          const text = error instanceof Rejection ? error.message : "La herramienta falló por un error interno y no se completó.";
          const id = error instanceof Rejection ? error.id : null;
          return {
            content: [{ type: "text", text }],
            isError: true,
            ...(tool.type === "action" && { structuredContent: { status: "not_done", id } }),
          };
        }
      },
    );
  }
  return server;
}

// Se arma un servidor nuevo en cada petición, así que el usuario y su rol siempre salen frescos de la base.
const mcpHandler = createMcpHandler(async ({ requestInfo }) => {
  const user = await findUser(requestInfo?.headers.get("x-user-id") ?? "");
  if (!user) throw new Error("El usuario de x-user-id no existe.");
  return buildMcpServer(user);
});
const respondMcp = toNodeHandler(mcpHandler);

// Rechazan peticiones que una página web abierta en el navegador mande a este servidor.
const validHost = localhostHostValidation();
const validOrigin = localhostOriginValidation();

const handleErrors: ErrorRequestHandler = (error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: `El servidor de herramientas falló: ${errorText(error)}` });
};

export const app = express();

app.all("/mcp", async (req, res) => {
  if (!validHost(req, res) || !validOrigin(req, res)) return;
  if (!(await findUser(req.header("x-user-id") ?? ""))) {
    res.status(400).json({ error: "Falta el encabezado x-user-id o el usuario no existe." });
    return;
  }
  await respondMcp(req, res);
});
app.use(handleErrors);
