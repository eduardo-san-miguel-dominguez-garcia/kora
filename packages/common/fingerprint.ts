import { createHash } from "node:crypto";

// Identifica un texto: si cambia una sola letra, cambia la huella.
export const fingerprint = (text: string) => createHash("sha256").update(text).digest("hex");
