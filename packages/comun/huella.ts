import { createHash } from "node:crypto";

// Identifica un texto: si cambia una sola letra, cambia la huella.
export const huella = (texto: string) => createHash("sha256").update(texto).digest("hex");
