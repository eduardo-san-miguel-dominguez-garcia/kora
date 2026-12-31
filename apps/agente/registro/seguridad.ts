// Guarda cada ataque en la bitácora y le avisa al equipo.
import { base } from "@kora/base-de-datos/conexion";

// La referencia es el ID del correo o del usuario. Es una sola instrucción SQL: se guardan los dos registros o ninguno.
// "usuario" queda vacío porque el aviso lo manda el sistema, no una persona.
export async function registrarAtaque(canal: "chat" | "correo", referencia: string): Promise<void> {
  const mensaje =
    canal === "chat"
      ? `${referencia} intentó manipular a Kora desde el chat. El mensaje se bloqueó.`
      : `El correo ${referencia} trae instrucciones para manipular a Kora. No se siguieron.`;
  await base.query(
    `WITH registro AS (
       INSERT INTO bitacora_seguridad (canal, referencia) VALUES ($1, $2)
     )
     INSERT INTO avisos (origen, mensaje, referencia) VALUES ('sistema', $3, $2)`,
    [canal, referencia, mensaje],
  );
}
