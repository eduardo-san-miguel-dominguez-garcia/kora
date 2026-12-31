// Las rutas de la API: GET /usuarios, GET /permisos, GET /correos y POST /chat.
import express, { type ErrorRequestHandler, type Request, type Response } from "express";
import { z } from "zod";
import { atender } from "../agente/atender.ts";
import { ConversacionAgotada, TiempoAgotado } from "../agente/limites.ts";
import { ocultarCorreos, prompt } from "../agente/prompt.ts";
import { config } from "@kora/comun/configuracion";
import { textoDeError } from "@kora/comun/errores";
import { TextoDemasiadoLargo } from "../modelos/embeddings.ts";
import { buscarCorreo, listarCorreos } from "@kora/base-de-datos/correos";
import { buscarUsuario, listarUsuarios, type Usuario } from "@kora/base-de-datos/usuarios";
import { listarPermisos, PERMISOS, ROLES } from "@kora/permisos";
import { buscarConversacion, empezarConversacion } from "../registro/conversaciones.ts";
import { armarDetalle } from "./detalle.ts";
import { htmlComoTexto } from "./html-como-texto.ts";

const esquemaChat = z.object({
  mensaje: z.string().trim().min(1),
  correo_id: z.string().trim().min(1).optional(),
  conversacion_id: z.string().trim().min(1).optional(),
});

export const rutas = express.Router();

const SIN_PERMISO_DE_CORREOS = "Tu rol no puede usar correos entrantes. Solo soporte y supervisor.";

// El usuario sale del encabezado y su rol, siempre de la base. Si falta o no existe, contesta el error y devuelve null.
async function leerUsuario(req: Request, res: Response): Promise<Usuario | null> {
  const usuarioId = req.header("x-usuario");
  if (!usuarioId) {
    res.status(400).json({ error: "Falta el encabezado x-usuario. Consulta los usuarios en GET /usuarios." });
    return null;
  }
  const usuario = await buscarUsuario(usuarioId);
  if (!usuario) res.status(400).json({ error: `El usuario "${usuarioId}" no existe. Consulta los usuarios en GET /usuarios.` });
  return usuario;
}

rutas.get("/usuarios", async (_req, res) => {
  res.json(await listarUsuarios());
});

// Lo que puede y no puede hacer cada rol. "acciones" trae sus claves, para que la web sepa qué opciones mostrar.
rutas.get("/permisos", (_req, res) => {
  res.json(Object.fromEntries(ROLES.map((rol) => [rol, { ...listarPermisos(rol), acciones: Object.keys(PERMISOS[rol].acciones) }])));
});

// Los correos que se pueden adjuntar. Las direcciones van ocultas igual que las recibe Kora.
rutas.get("/correos", async (req, res) => {
  const usuario = await leerUsuario(req, res);
  if (!usuario) return;
  if (!PERMISOS[usuario.rol].acciones.correos) {
    res.status(403).json({ error: SIN_PERMISO_DE_CORREOS });
    return;
  }
  const correos = await listarCorreos();
  res.json(
    correos.map(({ id, remitente, fecha, asunto, cuerpo_html }) => ({
      id,
      remitente: ocultarCorreos(remitente),
      fecha,
      asunto: ocultarCorreos(asunto),
      cuerpo: ocultarCorreos(htmlComoTexto(cuerpo_html)),
    })),
  );
});

rutas.post("/chat", async (req, res) => {
  const usuario = await leerUsuario(req, res);
  if (!usuario) return;

  const entrada = esquemaChat.safeParse(req.body);
  if (!entrada.success) {
    res.status(400).json({ error: 'Envía un JSON con "mensaje" y texto que no esté vacío. "correo_id" y "conversacion_id" son opcionales y también son texto.' });
    return;
  }
  const { mensaje, correo_id, conversacion_id } = entrada.data;

  // El permiso se revisa antes de buscar el correo: quien no lo tiene no se entera de si existe.
  if (correo_id && !PERMISOS[usuario.rol].acciones.correos) {
    res.status(403).json({ error: SIN_PERMISO_DE_CORREOS });
    return;
  }
  const correo = correo_id ? await buscarCorreo(correo_id) : null;
  if (correo_id && !correo) {
    res.status(400).json({ error: `El correo "${correo_id}" no existe.` });
    return;
  }

  // Un ID ajeno, uno que no existe y uno mal escrito reciben el mismo error.
  const conversacionId = conversacion_id ? await buscarConversacion(conversacion_id, usuario.id) : await empezarConversacion(usuario.id);
  if (!conversacionId) {
    res.status(400).json({ error: "Esa conversación no existe. Omite conversacion_id para empezar una nueva." });
    return;
  }

  const atendido = await atender(usuario, mensaje, correo, conversacionId);
  const { id, camino, respuesta, citas, llamadas, acciones, ataqueDetectado, error } = atendido;
  if (error instanceof TextoDemasiadoLargo) {
    res.status(400).json({ error: error.message, conversacion_id: conversacionId });
    return;
  }

  // Solo las que funcionaron, sin repetir. En la tabla "mensajes" quedan también las rechazadas.
  const herramientas = [...new Set(llamadas.filter(({ funciono }) => funciono).map(({ nombre }) => nombre))];
  const datos = {
    herramientas,
    // La confirmación oficial: viene del servidor de herramientas, no de lo que diga Kora.
    acciones,
    ataque_detectado: ataqueDetectado,
    conversacion_id: conversacionId,
    id,
    // null en una consulta directa: no los usó.
    modelo: camino === "directa" ? null : config.LLM_MODEL,
    prompt_version: camino === "directa" ? null : prompt.version,
    // Qué pasó por dentro.
    detalle: armarDetalle(atendido),
  };
  if (respuesta && citas) {
    const fuentes = citas.citadas.map(({ documento, titulo, version, seccion, seccion_titulo }) => ({
      documento,
      titulo,
      version,
      seccion,
      seccion_titulo,
    }));
    res.json({ respuesta, fuentes, ...datos });
  } else {
    // "acciones" dice si alguna alcanzó a hacerse antes de la falla.
    const codigo = error instanceof TiempoAgotado ? 504 : error instanceof ConversacionAgotada ? 409 : 502;
    res.status(codigo).json({ error: textoDeError(error), ...datos });
  }
});

export const manejarErrores: ErrorRequestHandler = (error, _req, res, _next) => {
  // Express rechaza los cuerpos de más de 100 KB antes de llegar a la búsqueda.
  if (error.type === "entity.too.large") {
    res.status(400).json({ error: new TextoDemasiadoLargo().message });
    return;
  }
  if (error.status >= 400 && error.status < 500) {
    res.status(error.status).json({ error: "La petición no es válida. Revisa que el JSON esté bien escrito." });
    return;
  }
  console.error(error);
  res.status(500).json({ error: "Ocurrió un error interno. Revisa la consola del servidor." });
};
