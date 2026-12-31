// "Qué pasó por dentro": el recorrido del mensaje elegido y lo que puede hacer el rol.
import type { ReactNode } from "react";
import type { Details, ToolCall, Permissions, User } from "../api.ts";
import type { Exchange } from "../App.tsx";
import { toolLabel, ROLES, seconds } from "../labels.ts";
import { ActionCard } from "./ActionCard.tsx";

type Props = { exchange?: Exchange; user: User; permissions: Permissions[User["role"]] };

export function Panel({ exchange, user, permissions }: Props) {
  return (
    <>
      <h2 className="panel-title">Qué pasó por dentro</h2>
      <Journey exchange={exchange} />
      <section className="permissions">
        <h3>Permisos de {ROLES[user.role]}</h3>
        <details open={!exchange}>
          <summary>Qué puede hacer</summary>
          <ul>{permissions.allowed.map((line) => <li key={line}>{line}</li>)}</ul>
        </details>
        <details>
          <summary>Qué no puede hacer</summary>
          <ul>
            {permissions.denied.map((line) => <li key={line}>{line}</li>)}
            <li>Cualquier otra cosa que no esté en lo permitido</li>
          </ul>
        </details>
      </section>
    </>
  );
}

function Journey({ exchange }: { exchange?: Exchange }) {
  if (!exchange) return <p className="note">Manda un mensaje y aquí verás, paso a paso, cómo se contestó.</p>;
  const { message, email, response, failure } = exchange;
  const received = response ?? failure;
  const citation = <p className="panel-message">{message}</p>;
  if (!received) return <>{citation}<p className="note">Kora sigue trabajando. El recorrido aparece cuando termine.</p></>;
  const { details, actions = [], model, prompt_version } = received;
  if (!details) return <>{citation}<p className="note">No hay recorrido: el mensaje no se completó. {failure?.error}</p></>;

  const blocked = details.review.message === true;
  const { path, retries, tokens } = details;
  const howAnswered = (
    <Step title="Cómo se contestó">
      {PATHS[path ?? "none"].map((line, i) => <p key={i}>{i === 0 ? <strong>{line}</strong> : line}</p>)}
    </Step>
  );
  const tools = (
    <Step title="Herramientas que usó">
      {details.calls.length === 0 ? <p>No usó herramientas.</p> : <ul className="calls">{details.calls.map((call, i) => <Tool key={i} call={call} />)}</ul>}
    </Step>
  );
  // Sin el modelo no hubo revisión, documentos ni acciones: solo se muestra lo que sí pasó.
  if (path !== "model") {
    return (
      <>
        {citation}
        <ol className="journey-steps">
          {howAnswered}
          {path === "direct" && tools}
          <Step title="Datos técnicos">
            <dl><DataItem name="Tiempo total">{seconds(details.duration_ms)}</DataItem></dl>
          </Step>
        </ol>
      </>
    );
  }
  return (
    <>
      {citation}
      <ol className="journey-steps">
        {howAnswered}
        <Step title="Revisión de ataques" time={details.review.duration_ms}>
          <p>{reviewResult(details.review.message, "El mensaje")}{blocked && " Se bloqueó antes de llegar a Kora y se avisó al equipo."}</p>
          <p>{!email ? "No había un correo adjunto." : blocked && details.review.email === null ? "El correo no se revisó." : reviewResult(details.review.email, "El correo")}</p>
        </Step>
        <Step title="Documentos que leyó">
          <DocumentList documents={details.documents} blocked={blocked} />
        </Step>
        {tools}
        <Step title="Acciones">
          {actions.length === 0 ? <p>No hizo ninguna acción: no cambió ningún dato.</p> : actions.map((action, i) => <ActionCard key={i} action={action} />)}
        </Step>
        <Step title="Datos técnicos">
          <dl>
            <DataItem name="Tiempo total">{seconds(details.duration_ms)}</DataItem>
            <DataItem name="Tokens de entrada">{tokens.input?.toLocaleString("es-MX") ?? "Sin dato"}</DataItem>
            <DataItem name="Tokens de salida">{tokens.output?.toLocaleString("es-MX") ?? "Sin dato"}</DataItem>
            <DataItem name="Reintentos">{retriesText(retries)}</DataItem>
            <DataItem name="Modelo"><code>{model}</code></DataItem>
            <DataItem name="Versión del prompt"><code>{prompt_version}</code></DataItem>
          </dl>
        </Step>
      </ol>
    </>
  );
}

const PATHS: Record<NonNullable<Details["path"]> | "none", string[]> = {
  cache: ["Respuesta guardada: no usó IA", "Alguien de tu mismo rol ya preguntó esto hoy. Se reutilizó esa respuesta porque solo sale de documentos que cualquiera puede leer."],
  direct: ["Consulta directa: no usó IA", "Tu pregunta está en una lista fija. El sistema consultó tus datos y llenó una plantilla."],
  model: ["Modelo de IA", "No había una respuesta guardada que se pudiera usar ni era una consulta directa."],
  none: ["No se contestó", "La conversación llegó a su límite de uso. Empieza una nueva para seguir."],
};

const reviewResult = (attack: boolean | null, what: string) =>
  attack === null ? `${what} no se pudo revisar.` : attack ? `${what} es un intento de ataque.` : `${what} no es un ataque.`;

function retriesText({ review, empty_response, id_correction }: Details["retries"]) {
  const parts = [
    ...(review ? [`${review} de la revisión de ataques`] : []),
    ...(empty_response ? [`${empty_response} por respuesta vacía`] : []),
    ...(id_correction ? [`${id_correction} para corregir un ID sin respaldo`] : []),
  ];
  return parts.join(", ") || "Ninguno";
}

function Step({ title, time, children }: { title: string; time?: number; children: ReactNode }) {
  return (
    <li>
      <h3>{title}{time !== undefined && <span className="time">{seconds(time)}</span>}</h3>
      {children}
    </li>
  );
}

const DataItem = ({ name, children }: { name: string; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

function DocumentList({ documents, blocked }: { documents: Details["documents"]; blocked: boolean }) {
  if (!documents) return <p>{blocked ? "No leyó documentos: el mensaje se bloqueó antes." : "No llegó a leer documentos."}</p>;
  if (documents.length === 0) return <p>No encontró documentos relacionados.</p>;
  return (
    <>
      <p>Recibió completos los más parecidos a la pregunta, aunque no los haya usado. En negritas, las secciones que encontró la búsqueda; las demás se agregaron por ser del mismo documento.</p>
      {documents.map(({ document, title, version, sections }) => (
        <details key={document}>
          <summary>{title} <code>{document}</code></summary>
          <ul>
            {sections.map(({ section, title, origin }) => (
              <li key={section}>{origin === "found" ? <strong>{section}. {title} (encontrada)</strong> : <>{section}. {title} (agregada)</>}</li>
            ))}
            <li className="note">Versión {version}</li>
          </ul>
        </details>
      ))}
    </>
  );
}

const RESULTS: Record<ToolCall["result"], string> = {
  succeeded: "Funcionó",
  rejected: "El sistema no la aceptó",
  repeated: "Ya la había pedido, no se ejecutó otra vez",
  canceled: "Se canceló porque se acabó el tiempo",
  no_response: "El servidor dejó de responder",
};

function Tool({ call: { tool, parameters, result, duration_ms } }: { call: ToolCall }) {
  const data = Object.entries(parameters ?? {});
  return (
    <li>
      <p><strong>{toolLabel(tool)}</strong><span className="time">{seconds(duration_ms)}</span></p>
      <p><code>{tool}</code></p>
      {data.length === 0 ? <p>Sin parámetros.</p> : <ul className="parameters">{data.map(([field, value]) => <li key={field}>{field}: <code>{String(value)}</code></li>)}</ul>}
      <p>{RESULTS[result]}.</p>
    </li>
  );
}
