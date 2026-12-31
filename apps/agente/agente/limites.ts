// Hasta dónde llega Kora en un mensaje y en una conversación. Los valores salen del .env.
import { config } from "@kora/comun/configuracion";

// El mensaje completo se pasó de LIMITE_SEGUNDOS y se canceló.
export class TiempoAgotado extends Error {
  override message = `Kora tardó más de ${config.LIMITE_SEGUNDOS} segundos y se canceló la respuesta. Puedes intentarlo otra vez.`;
}

// La conversación llegó a LIMITE_TOKENS.
export class ConversacionAgotada extends Error {
  override message = "Esta conversación llegó a su límite de uso. Empieza una conversación nueva para seguir.";
}

// Empieza a contar al recibir el mensaje. Todas las peticiones al modelo de ese mensaje comparten esta señal.
export const empezarReloj = () => AbortSignal.timeout(config.LIMITE_SEGUNDOS * 1000);
