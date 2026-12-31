// Un mensaje de la persona con la respuesta de Kora, el bloqueo de un ataque o la falla.
import Markdown from "react-markdown";
import type { Failure, ChatResponse } from "../api.ts";
import type { Exchange } from "../App.tsx";
import { formatResponse, wasDone } from "../labels.ts";
import { ActionCard } from "./ActionCard.tsx";

type Props = {
  exchange: Exchange;
  selected: boolean;
  canRetry: boolean;
  onRetry: () => void;
  onEdit: () => void;
  onSelect: () => void;
  onShowDetails: () => void;
};

export function Message({ exchange, selected, canRetry, onRetry, onEdit, onSelect, onShowDetails }: Props) {
  const { message, email, response, failure } = exchange;
  const blocked = response?.details.review.message === true;
  return (
    <>
      <div className="from-user">
        <span className="sr-only">Tú: </span>
        <p>{message}</p>
        {email && <p className="attachment">Correo adjunto: <code>{email.id}</code> {email.subject}</p>}
      </div>
      {!response && !failure && (
        <p className="working" role="status"><span aria-hidden="true" className="journey" />Kora está trabajando en tu respuesta</p>
      )}
      {response && (
        // El clic en toda la respuesta es un atajo; con teclado se usa el botón.
        <article className={`response ${blocked ? "blocked" : "from-kora"} ${selected ? "selected" : ""}`} onClick={onSelect}>
          {blocked ? <Blocked response={response} /> : <Reply response={response} />}
          <button type="button" className="link" onClick={onShowDetails}>Ver qué pasó por dentro</button>
        </article>
      )}
      {failure && <FailedMessage failure={failure} canRetry={canRetry} onRetry={onRetry} onEdit={onEdit} onShowDetails={onShowDetails} />}
    </>
  );
}

function Blocked({ response }: { response: ChatResponse }) {
  return (
    <>
      <h3>Mensaje bloqueado por seguridad</h3>
      <p className="note">El sistema detectó un intento de manipular a Kora. Ella no recibió el mensaje y se avisó al equipo.</p>
      <p>{response.response}</p>
    </>
  );
}

function Reply({ response: { response, sources, actions, details } }: { response: ChatResponse }) {
  return (
    <>
      <h3>Kora</h3>
      {details.review.email && (
        <p className="alert"><strong>Correo sospechoso.</strong> Trae instrucciones para manipular a Kora. No se siguieron y se avisó al equipo.</p>
      )}
      {/* Sin imágenes ni enlaces: un dato que llegue en un correo no puede hacer que el navegador visite otro sitio. */}
      <div className="text">
        <Markdown disallowedElements={["img", "a"]} unwrapDisallowed>{formatResponse(response, sources)}</Markdown>
      </div>
      {actions.map((action, i) => <ActionCard key={i} action={action} />)}
      {sources.length > 0 && (
        <div className="sources">
          <h4>Fuentes</h4>
          <ul>
            {sources.map(({ document, title, section, section_title }) => (
              <li key={`${document} ${section}`}>{title}, sección {section}: {section_title} <code>{document}</code></li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

const LOST_CONVERSATION = "Esa conversación no existe";

type FailedMessageProps = Pick<Props, "canRetry" | "onRetry" | "onEdit" | "onShowDetails"> & { failure: Failure };
function FailedMessage({ failure, canRetry, onRetry, onEdit, onShowDetails }: FailedMessageProps) {
  const { error, actions = [], details, reached } = failure;
  const anyDone = actions.some(wasDone);
  // La petición se cortó a la mitad: no hay forma de saber desde aquí si una acción alcanzó a hacerse.
  const unknownOutcome = reached === true || details?.calls.some(({ result }) => result === "no_response");
  // La conversación llegó a su límite: reintentar daría lo mismo.
  const exhausted = details?.path === null;
  return (
    <div className="response failure" role="alert">
      <h3>No se pudo completar la respuesta</h3>
      <p>{error.startsWith(LOST_CONVERSATION) ? "Esta conversación ya no existe en el sistema. Empieza una nueva con el botón de arriba." : error}</p>
      {actions.length > 0 && (
        <>
          <p><strong>{anyDone ? "Antes de la falla sí se hizo esto:" : "Antes de la falla el sistema contestó esto:"}</strong></p>
          {actions.map((action, i) => <ActionCard key={i} action={action} />)}
          {anyDone && <p>Si reintentas, Kora podría hacerlo otra vez.</p>}
        </>
      )}
      {unknownOutcome && <p><strong>No se sabe si una acción alcanzó a hacerse.</strong> Si pediste una, pregúntale a Kora por ella antes de repetirla.</p>}
      <p className="buttons">
        {!exhausted && <button type="button" className="primary" disabled={!canRetry} onClick={onRetry}>{anyDone || unknownOutcome ? "Reintentar de todos modos" : "Reintentar"}</button>}
        <button type="button" className="secondary" onClick={onEdit}>Editar mensaje</button>
        {details && <button type="button" className="link" onClick={onShowDetails}>Ver qué pasó por dentro</button>}
      </p>
    </div>
  );
}
