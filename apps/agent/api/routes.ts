// Las rutas de la API: GET /users, GET /permissions, GET /emails y POST /chat.
import express, { type ErrorRequestHandler, type Request, type Response } from "express";
import { z } from "zod";
import { handleMessage } from "../agent/handle-message.ts";
import { ConversationExhausted, TimeExceeded } from "../agent/limits.ts";
import { maskEmails, prompt } from "../agent/prompt.ts";
import { config } from "@kora/common/config";
import { errorText } from "@kora/common/errors";
import { TextTooLong } from "../models/embeddings.ts";
import { findEmail, listEmails } from "@kora/database/emails";
import { findUser, listUsers, type User } from "@kora/database/users";
import { listPermissions, PERMISSIONS, ROLES } from "@kora/permissions";
import { findConversation, startConversation } from "../records/conversations.ts";
import { buildDetails } from "./details.ts";
import { htmlToText } from "./html-to-text.ts";

const chatSchema = z.object({
  message: z.string().trim().min(1),
  email_id: z.string().trim().min(1).optional(),
  conversation_id: z.string().trim().min(1).optional(),
});

export const router = express.Router();

const NO_EMAIL_PERMISSION = "Tu rol no puede usar correos entrantes. Solo soporte y supervisor.";

// El usuario sale del encabezado y su rol, siempre de la base. Si falta o no existe, contesta el error y devuelve null.
async function readUser(req: Request, res: Response): Promise<User | null> {
  const userId = req.header("x-user-id");
  if (!userId) {
    res.status(400).json({ error: "Falta el encabezado x-user-id. Consulta los usuarios en GET /users." });
    return null;
  }
  const user = await findUser(userId);
  if (!user) res.status(400).json({ error: `El usuario "${userId}" no existe. Consulta los usuarios en GET /users.` });
  return user;
}

router.get("/users", async (_req, res) => {
  res.json(await listUsers());
});

// Lo que puede y no puede hacer cada rol. "actions" trae sus claves, para que la web sepa qué opciones mostrar.
router.get("/permissions", (_req, res) => {
  res.json(Object.fromEntries(ROLES.map((role) => [role, { ...listPermissions(role), actions: Object.keys(PERMISSIONS[role].actions) }])));
});

// Los correos que se pueden adjuntar. Las direcciones van ocultas igual que las recibe Kora.
router.get("/emails", async (req, res) => {
  const user = await readUser(req, res);
  if (!user) return;
  if (!PERMISSIONS[user.role].actions.emails) {
    res.status(403).json({ error: NO_EMAIL_PERMISSION });
    return;
  }
  const emails = await listEmails();
  res.json(
    emails.map(({ id, sender, date, subject, body_html }) => ({
      id,
      sender: maskEmails(sender),
      date,
      subject: maskEmails(subject),
      body: maskEmails(htmlToText(body_html)),
    })),
  );
});

router.post("/chat", async (req, res) => {
  const user = await readUser(req, res);
  if (!user) return;

  const input = chatSchema.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: 'Envía un JSON con "message" y texto que no esté vacío. "email_id" y "conversation_id" son opcionales y también son texto.' });
    return;
  }
  const { message, email_id, conversation_id } = input.data;

  // El permiso se revisa antes de buscar el correo: quien no lo tiene no se entera de si existe.
  if (email_id && !PERMISSIONS[user.role].actions.emails) {
    res.status(403).json({ error: NO_EMAIL_PERMISSION });
    return;
  }
  const email = email_id ? await findEmail(email_id) : null;
  if (email_id && !email) {
    res.status(400).json({ error: `El correo "${email_id}" no existe.` });
    return;
  }

  // Un ID ajeno, uno que no existe y uno mal escrito reciben el mismo error.
  const conversationId = conversation_id ? await findConversation(conversation_id, user.id) : await startConversation(user.id);
  if (!conversationId) {
    res.status(400).json({ error: "Esa conversación no existe. Omite conversation_id para empezar una nueva." });
    return;
  }

  const handled = await handleMessage(user, message, email, conversationId);
  const { id, path, response, citations, calls, actions, attackDetected, error } = handled;
  if (error instanceof TextTooLong) {
    res.status(400).json({ error: error.message, conversation_id: conversationId });
    return;
  }

  // Solo las que funcionaron, sin repetir. En la tabla "messages" quedan también las rechazadas.
  const tools = [...new Set(calls.filter(({ succeeded }) => succeeded).map(({ name }) => name))];
  const data = {
    tools,
    // La confirmación oficial: viene del servidor de herramientas, no de lo que diga Kora.
    actions,
    attack_detected: attackDetected,
    conversation_id: conversationId,
    id,
    // null en una consulta directa: no los usó.
    model: path === "direct" ? null : config.LLM_MODEL,
    prompt_version: path === "direct" ? null : prompt.version,
    // Qué pasó por dentro.
    details: buildDetails(handled),
  };
  if (response && citations) {
    const sources = citations.cited.map(({ document, title, version, section, section_title }) => ({
      document,
      title,
      version,
      section,
      section_title,
    }));
    res.json({ response, sources, ...data });
  } else {
    // "actions" dice si alguna alcanzó a hacerse antes de la falla.
    const code = error instanceof TimeExceeded ? 504 : error instanceof ConversationExhausted ? 409 : 502;
    res.status(code).json({ error: errorText(error), ...data });
  }
});

export const handleErrors: ErrorRequestHandler = (error, _req, res, _next) => {
  // Express rechaza los cuerpos de más de 100 KB antes de llegar a la búsqueda.
  if (error.type === "entity.too.large") {
    res.status(400).json({ error: new TextTooLong().message });
    return;
  }
  if (error.status >= 400 && error.status < 500) {
    res.status(error.status).json({ error: "La petición no es válida. Revisa que el JSON esté bien escrito." });
    return;
  }
  console.error(error);
  res.status(500).json({ error: "Ocurrió un error interno. Revisa la consola del servidor." });
};
