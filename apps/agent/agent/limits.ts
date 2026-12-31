// Hasta dónde llega Kora en un mensaje y en una conversación. Los valores salen del .env.
import { config } from "@kora/common/config";

// El mensaje completo se pasó de LIMIT_SECONDS y se canceló.
export class TimeExceeded extends Error {
  override message = `Kora tardó más de ${config.LIMIT_SECONDS} segundos y se canceló la respuesta. Puedes intentarlo otra vez.`;
}

// La conversación llegó a LIMIT_TOKENS.
export class ConversationExhausted extends Error {
  override message = "Esta conversación llegó a su límite de uso. Empieza una conversación nueva para seguir.";
}

// Empieza a contar al recibir el mensaje. Todas las peticiones al modelo de ese mensaje comparten esta señal.
export const startTimer = () => AbortSignal.timeout(config.LIMIT_SECONDS * 1000);
