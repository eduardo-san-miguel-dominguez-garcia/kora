// El cuadro para escribir, con el correo adjunto si el rol puede usarlo.
import { useId, useState, type KeyboardEvent, type RefObject, type SubmitEvent } from "react";
import type { Email, User } from "../api.ts";
import { EmailPicker } from "./EmailPicker.tsx";

type Props = {
  user?: User;
  canAttach: boolean;
  canSend: boolean;
  textBox: RefObject<HTMLTextAreaElement | null>;
  text: string;
  email: Email | null;
  onTextChange: (text: string) => void;
  onEmailChange: (email: Email | null) => void;
  onSend: (message: string, email: Email | null) => void;
};

export function Composer({ user, canAttach, canSend, textBox, text, email, onTextChange, onEmailChange, onSend }: Props) {
  const [picking, setPicking] = useState(false);
  const id = useId();
  const ready = canSend && text.trim() !== "";

  function send(event?: SubmitEvent) {
    event?.preventDefault();
    if (!ready) return;
    onSend(text.trim(), email);
    onTextChange("");
    onEmailChange(null);
    textBox.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    // Con un teclado que compone letras, ese Enter confirma la letra y no envía. 229 es para Safari.
    if (!event.nativeEvent.isComposing && event.keyCode !== 229) send();
  }

  return (
    <form className="composer" onSubmit={send}>
      {email && (
        <p className="attachment">
          Correo adjunto: <code>{email.id}</code> {email.subject}
          <button type="button" className="link" onClick={() => onEmailChange(null)}>Quitar</button>
        </p>
      )}
      <label className="sr-only" htmlFor={id}>Mensaje para Kora</label>
      <textarea
        id={id}
        ref={textBox}
        rows={2}
        value={text}
        placeholder={email ? "¿Qué hacemos con este correo? Por ejemplo: resúmelo" : "Escribe tu mensaje"}
        onChange={(event) => onTextChange(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <div className="buttons">
        <span className="hint">Enter envía, Shift + Enter hace un salto de línea</span>
        {canAttach && <button type="button" className="secondary" onClick={() => setPicking(true)}>{email ? "Cambiar correo" : "Adjuntar correo"}</button>}
        <button type="submit" className="primary" disabled={!ready}>Enviar</button>
      </div>
      {picking && user && (
        <EmailPicker
          userId={user.id}
          onClose={() => setPicking(false)}
          onAttach={(selected) => {
            onEmailChange(selected);
            setPicking(false);
          }}
        />
      )}
    </form>
  );
}
