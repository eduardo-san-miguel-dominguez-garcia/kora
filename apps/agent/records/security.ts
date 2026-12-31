// Guarda cada ataque en la bitácora y le avisa al equipo.
import { db } from "@kora/database/connection";

// La referencia es el ID del correo o del usuario. Es una sola instrucción SQL: se guardan los dos registros o ninguno.
// "user_id" queda vacío porque el aviso lo manda el sistema, no una persona.
export async function recordAttack(channel: "chat" | "email", reference: string): Promise<void> {
  const message =
    channel === "chat"
      ? `${reference} intentó manipular a Kora desde el chat. El mensaje se bloqueó.`
      : `El correo ${reference} trae instrucciones para manipular a Kora. No se siguieron.`;
  await db.query(
    `WITH record AS (
       INSERT INTO security_log (channel, reference) VALUES ($1, $2)
     )
     INSERT INTO notices (origin, message, reference) VALUES ('system', $3, $2)`,
    [channel, reference, message],
  );
}
