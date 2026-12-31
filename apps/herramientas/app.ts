// El servidor MCP: recibe al usuario en x-usuario y le ofrece solo las herramientas de su rol.
import express, { type ErrorRequestHandler } from "express";
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from "@modelcontextprotocol/node";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { buscarUsuario, type Usuario } from "@kora/base-de-datos/usuarios";
import { textoDeError } from "@kora/comun/errores";
import { ejecutar, herramientasDe } from "./herramientas/index.ts";
import { Rechazo } from "./herramientas/herramienta.ts";

function crearServidorMcp(usuario: Usuario): McpServer {
  const servidor = new McpServer({ name: "kora-herramientas", version: "0.9.0" });
  for (const herramienta of herramientasDe(usuario)) {
    servidor.registerTool(
      herramienta.nombre,
      {
        description: herramienta.descripcion,
        inputSchema: herramienta.parametros,
        annotations: { readOnlyHint: herramienta.tipo === "consulta" },
      },
      async (parametros) => {
        try {
          const resultado = await ejecutar(herramienta, usuario, parametros);
          if (typeof resultado === "string") return { content: [{ type: "text", text: resultado }] };
          // Kora solo recibe el texto. Lo demás es para "acciones", la confirmación que devuelve la API, o para las consultas directas.
          const { texto, ...datos } = resultado;
          return { content: [{ type: "text", text: texto }], structuredContent: datos };
        } catch (error) {
          // Un rechazo se le explica a Kora. Los detalles de una falla interna se quedan en la consola.
          if (!(error instanceof Rechazo)) console.error(`${herramienta.nombre}: ${textoDeError(error)}`);
          const texto = error instanceof Rechazo ? error.message : "La herramienta falló por un error interno y no se completó.";
          const id = error instanceof Rechazo ? error.id : null;
          return {
            content: [{ type: "text", text: texto }],
            isError: true,
            ...(herramienta.tipo === "accion" && { structuredContent: { estado: "no_hecha", id } }),
          };
        }
      },
    );
  }
  return servidor;
}

// Se arma un servidor nuevo en cada petición, así que el usuario y su rol siempre salen frescos de la base.
const manejadorMcp = createMcpHandler(async ({ requestInfo }) => {
  const usuario = await buscarUsuario(requestInfo?.headers.get("x-usuario") ?? "");
  if (!usuario) throw new Error("El usuario de x-usuario no existe.");
  return crearServidorMcp(usuario);
});
const responderMcp = toNodeHandler(manejadorMcp);

// Rechazan peticiones que una página web abierta en el navegador mande a este servidor.
const hostValido = localhostHostValidation();
const origenValido = localhostOriginValidation();

const manejarErrores: ErrorRequestHandler = (error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: `El servidor de herramientas falló: ${textoDeError(error)}` });
};

export const app = express();

app.all("/mcp", async (req, res) => {
  if (!hostValido(req, res) || !origenValido(req, res)) return;
  if (!(await buscarUsuario(req.header("x-usuario") ?? ""))) {
    res.status(400).json({ error: "Falta el encabezado x-usuario o el usuario no existe." });
    return;
  }
  await responderMcp(req, res);
});
app.use(manejarErrores);
