// La conversación: los mensajes, las preguntas de ejemplo y el cuadro para escribir.
import { useEffect, useRef, useState } from "react";
import type { Email, User } from "../api.ts";
import type { Exchange } from "../App.tsx";
import { examplesFor } from "../examples.ts";
import { Message } from "./Message.tsx";
import { Composer } from "./Composer.tsx";

type Props = {
  user?: User;
  canAttach: boolean;
  exchanges: Exchange[];
  selected?: number;
  connected: boolean;
  busy: boolean;
  onSend: (message: string, email: Email | null) => void;
  onRetry: (exchange: Exchange) => void;
  onSelect: (id: number) => void;
  onShowDetails: (id: number) => void;
};

export function Chat({ user, canAttach, exchanges, selected, connected, busy, onSend, onRetry, onSelect, onShowDetails }: Props) {
  const [text, setText] = useState("");
  const [email, setEmail] = useState<Email | null>(null);
  const textBox = useRef<HTMLTextAreaElement>(null);
  const last = useRef<HTMLLIElement>(null);
  const latest = exchanges.at(-1);

  // Al enviar y al recibir la respuesta, el último mensaje queda a la vista desde su inicio.
  useEffect(() => {
    last.current?.scrollIntoView({ block: "start" });
  }, [latest]);

  function edit(exchange: Exchange) {
    setText(exchange.message);
    setEmail(exchange.email);
    textBox.current?.focus();
  }

  return (
    <main className="chat">
      <div className="conversation">
        {user && exchanges.length === 0 && (
          <section className="welcome">
            <h2>Hola, {user.name.split(" ")[0]}. ¿En qué te ayudo?</h2>
            <p>Escribe tu pregunta o empieza con un ejemplo:</p>
            <ul>
              {examplesFor(user).map(({ text, attack }) => (
                <li key={text}>
                  <button type="button" className={attack ? "example example-attack" : "example"} disabled={!connected} onClick={() => onSend(text, null)}>
                    {attack && <strong>Prueba de seguridad: intento de ataque</strong>}
                    {text}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <ol className="messages" role="log" aria-label="Conversación con Kora">
          {exchanges.map((exchange) => (
            <li key={exchange.id} ref={exchange === latest ? last : undefined}>
              <Message
                exchange={exchange}
                selected={exchange.id === selected}
                canRetry={connected && !busy && exchange === latest}
                onRetry={() => onRetry(exchange)}
                onEdit={() => edit(exchange)}
                onSelect={() => onSelect(exchange.id)}
                onShowDetails={() => onShowDetails(exchange.id)}
              />
            </li>
          ))}
        </ol>
      </div>
      <Composer
        user={user}
        canAttach={canAttach}
        canSend={connected && !busy}
        textBox={textBox}
        text={text}
        email={email}
        onTextChange={setText}
        onEmailChange={setEmail}
        onSend={onSend}
      />
    </main>
  );
}
