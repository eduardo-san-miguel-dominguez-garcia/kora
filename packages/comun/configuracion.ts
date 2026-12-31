// Lee y valida las variables de entorno. Nada de esto se escribe en el código.
import "./entorno.ts";
import { z } from "zod";

const esquema = z
  .object({
    DB_HOST: z.string().min(1),
    DB_PORT: z.coerce.number().int().positive(),
    DB_USERNAME: z.string().min(1),
    DB_PASSWORD: z.string(),
    DB_NAME: z.string().min(1),
    LLM_PROVIDER: z.enum(["openai_compatible", "anthropic"]),
    LLM_BASE_URL: z.url(),
    LLM_MODEL: z.string().min(1),
    LLM_API_KEY: z.string().default(""),
    LLM_REASONING: z.enum(["", "none", "minimal", "low", "medium", "high", "xhigh"]).default(""),
    // Vacía no se manda al proveedor, porque algunos modelos no la aceptan.
    LLM_TEMPERATURE: z.literal("").or(z.coerce.number().min(0).max(2)).default(""),
    // Tokens con los que se carga el LLM en LM Studio.
    LLM_CONTEXT: z.coerce.number().int().positive().default(16384),
    // Lo más que puede tardar un mensaje completo, en segundos.
    LIMITE_SEGUNDOS: z.coerce.number().positive().default(30),
    // Tokens por conversación. Solo cuenta si el LLM no corre en esta computadora.
    LIMITE_TOKENS: z.coerce.number().int().positive().default(200_000),
    EMBED_BASE_URL: z.url(),
    EMBED_MODEL: z.string().min(1),
    // Tiene valor predeterminado para que un .env anterior al paso 5 siga sirviendo.
    HERRAMIENTAS_URL: z.url().default("http://127.0.0.1:4001/mcp"),
  })
  .refine((c) => c.LLM_PROVIDER !== "anthropic" || c.LLM_API_KEY !== "", {
    path: ["LLM_API_KEY"],
    message: "es obligatoria con LLM_PROVIDER=anthropic",
  })
  .refine((c) => c.LLM_PROVIDER !== "anthropic" || c.LLM_REASONING === "", {
    path: ["LLM_REASONING"],
    message: "solo funciona con LLM_PROVIDER=openai_compatible; déjala vacía",
  });

const resultado = esquema.safeParse(process.env);

if (!resultado.success) {
  console.error("Configuración inválida. Revisa tu archivo .env (usa .env.example como guía):");
  for (const problema of resultado.error.issues) {
    console.error(`- ${problema.path.join(".")}: ${problema.message}`);
  }
  process.exit(1);
}

export const config = resultado.data;
