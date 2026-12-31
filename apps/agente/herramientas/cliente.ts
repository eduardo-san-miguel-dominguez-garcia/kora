// Habla con el servidor MCP de apps/herramientas en nombre de un usuario.
import { z } from "zod";
import { Client, ProtocolError, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { listarUsuarios } from "@kora/base-de-datos/usuarios";
import { config } from "@kora/comun/configuracion";
import { textoDeError } from "@kora/comun/errores";
import { huella } from "@kora/comun/huella";
import { ROLES } from "@kora/permisos";
import { TiempoAgotado } from "../agente/limites.ts";

const TIEMPO_MAXIMO_MS = 10_000;

export type Herramienta = { nombre: string; descripcion: string; parametros: Record<string, unknown>; soloConsulta: boolean };
// "confirmacion" solo viene en las acciones: cómo quedó y con qué registro. "lista", en las consultas que devuelven una.
export type ResultadoDeHerramienta = { texto: string; rechazada: boolean; confirmacion?: Confirmacion; lista?: Lista };

const esquemaConfirmacion = z.object({ estado: z.enum(["aprobada", "pendiente", "rechazada", "hecha", "no_hecha"]), id: z.string().nullable() });
type Confirmacion = z.infer<typeof esquemaConfirmacion>;
export type EstadoDeAccion = Confirmacion["estado"];
const esquemaLista = z.object({ total: z.number(), renglones: z.array(z.string()) });
type Lista = z.infer<typeof esquemaLista>;

export class HerramientasNoDisponibles extends Error {
  constructor(causa: unknown) {
    super(`El servidor de herramientas no respondió en ${config.HERRAMIENTAS_URL} (${textoDeError(causa)}). Enciéndelo con "pnpm dev".`);
  }
}

// Con "soloConsultas" no se ofrecen las acciones y, si el modelo pide una, se rechaza aquí sin llegar al servidor.
// El usuario va en el encabezado, puesto aquí por el backend. El modelo no lo ve ni lo puede cambiar.
// Al terminar el tiempo de "reloj" se cancela una consulta, pero una acción se deja terminar.
export async function conectarHerramientas(usuarioId: string, soloConsultas = false, reloj?: AbortSignal) {
  const cliente = new Client(
    { name: "kora-agente", version: "0.9.0" },
    { versionNegotiation: { mode: "auto", probe: { timeoutMs: TIEMPO_MAXIMO_MS } } },
  );
  const transporte = new StreamableHTTPClientTransport(new URL(config.HERRAMIENTAS_URL), {
    requestInit: { headers: { "x-usuario": usuarioId } },
  });
  const opciones = { timeout: TIEMPO_MAXIMO_MS, signal: reloj };

  try {
    await cliente.connect(transporte, opciones);
    const { tools } = await cliente.listTools(undefined, opciones);
    const herramientas = tools
      .map(
        ({ name, description, inputSchema, annotations }): Herramienta => ({
          nombre: name,
          descripcion: description ?? "",
          parametros: inputSchema,
          // Si el servidor no lo aclara, se trata como una acción.
          soloConsulta: annotations?.readOnlyHint === true,
        }),
      )
      .filter(({ soloConsulta }) => soloConsulta || !soloConsultas);
    return {
      herramientas,
      async llamar(nombre: string, parametros: Record<string, unknown>): Promise<ResultadoDeHerramienta> {
        if (soloConsultas && !herramientas.some((herramienta) => herramienta.nombre === nombre)) {
          return { texto: "Con un correo adjunto solo hay herramientas de consulta. Para una acción, la persona debe pedirla en otro mensaje, sin el correo.", rechazada: true };
        }
        const esConsulta = herramientas.some((herramienta) => herramienta.nombre === nombre && herramienta.soloConsulta);
        try {
          const { content, isError, structuredContent } = await cliente.callTool({ name: nombre, arguments: parametros }, esConsulta ? opciones : { timeout: TIEMPO_MAXIMO_MS });
          const texto = content.map((parte) => (parte.type === "text" ? parte.text : "")).join("\n");
          return {
            texto,
            rechazada: isError === true,
            confirmacion: esquemaConfirmacion.safeParse(structuredContent).data,
            lista: esquemaLista.safeParse(structuredContent).data,
          };
        } catch (error) {
          if (esConsulta && reloj?.aborted) throw new TiempoAgotado();
          // El servidor contestó que no: por ejemplo, el modelo pidió una herramienta que no es de su rol.
          if (error instanceof ProtocolError) return { texto: `La herramienta ${nombre} no está disponible.`, rechazada: true };
          throw new HerramientasNoDisponibles(error);
        }
      },
      cerrar: () => cliente.close(),
    };
  } catch (error) {
    await cliente.close().catch(() => {});
    if (reloj?.aborted) throw new TiempoAgotado();
    throw new HerramientasNoDisponibles(error);
  }
}

// Cambia si cambian los nombres, descripciones o parámetros de las herramientas, si son consulta o acción, o qué rol ve cada una.
export async function huellaDeLasHerramientas(): Promise<string> {
  const usuarios = await listarUsuarios();
  const porRol = [];
  for (const rol of ROLES) {
    const usuario = usuarios.find((u) => u.rol === rol);
    if (!usuario) throw new Error(`No hay un usuario con el rol ${rol}. Corre "pnpm db:crear".`);
    const { herramientas, cerrar } = await conectarHerramientas(usuario.id);
    await cerrar();
    porRol.push([rol, herramientas]);
  }
  return huella(JSON.stringify(porRol));
}

// "pnpm dev" enciende el agente y las herramientas a la vez, así que el agente les da unos segundos.
export async function esperarHerramientas(segundos: number): Promise<void> {
  const limite = Date.now() + segundos * 1000;
  while (true) {
    try {
      await huellaDeLasHerramientas();
      return;
    } catch (error) {
      if (!(error instanceof HerramientasNoDisponibles) || Date.now() > limite) throw error;
      await new Promise((seguir) => setTimeout(seguir, 500));
    }
  }
}
