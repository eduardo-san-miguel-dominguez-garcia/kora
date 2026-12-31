// La lista de correos entrantes. Se ve el contenido completo, como texto, antes de adjuntarlo.
import { useEffect, useState } from "react";
import { fetchEmails, type Email } from "../api.ts";
import { formatShortDate } from "../labels.ts";
import { Dialog } from "./Dialog.tsx";

type Props = { userId: string; onClose: () => void; onAttach: (email: Email) => void };

export function EmailPicker({ userId, onClose, onAttach }: Props) {
  const [emails, setEmails] = useState<Email[]>();
  const [error, setError] = useState("");
  const [viewed, setViewed] = useState<Email>();

  useEffect(() => {
    let active = true;
    fetchEmails(userId).then(
      (received) => active && setEmails(received),
      (failure: Error) => active && setError(failure.message),
    );
    return () => {
      active = false;
    };
  }, [userId]);

  return (
    <Dialog title="Adjuntar un correo" onClose={onClose}>
      {error && <p role="alert">No se pudieron leer los correos. {error}</p>}
      {!emails && !error && <p role="status">Leyendo los correos</p>}
      {emails?.length === 0 && <p>No hay correos entrantes.</p>}
      <div className="emails">
        <ul>
          {emails?.map((email) => (
            <li key={email.id}>
              <button type="button" aria-pressed={email === viewed} onClick={() => setViewed(email)}>
                <strong>{email.subject}</strong>
                <span>{email.sender}</span>
                <span><code>{email.id}</code> {formatShortDate(email.date)}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="email-preview" aria-live="polite">
          {viewed ? (
            <>
              <p><strong>{viewed.subject}</strong><br />De: {viewed.sender}</p>
              <pre>{viewed.body}</pre>
              <p className="note">Se muestra todo el texto que recibirá Kora, también el que venga oculto en el correo.</p>
              <button type="button" className="primary" onClick={() => onAttach(viewed)}>Adjuntar este correo</button>
            </>
          ) : (
            emails && <p className="note">Elige un correo para leerlo antes de adjuntarlo.</p>
          )}
        </div>
      </div>
    </Dialog>
  );
}
