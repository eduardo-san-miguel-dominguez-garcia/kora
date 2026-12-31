// "Qué pasó por dentro": el recorrido del mensaje elegido y lo que puede hacer el rol.
import type { ReactNode } from "react";
import type { Detalle, Llamada, Permisos, Usuario } from "../api.ts";
import type { Intercambio } from "../App.tsx";
import { nombreDeHerramienta, ROLES, segundos } from "../textos.ts";
import { TarjetaDeAccion } from "./TarjetaDeAccion.tsx";

type Props = { intercambio?: Intercambio; usuario: Usuario; permisos: Permisos[Usuario["rol"]] };

export function Panel({ intercambio, usuario, permisos }: Props) {
  return (
    <>
      <h2 className="panel-titulo">Qué pasó por dentro</h2>
      <Recorrido intercambio={intercambio} />
      <section className="permisos">
        <h3>Permisos de {ROLES[usuario.rol]}</h3>
        <details open={!intercambio}>
          <summary>Qué puede hacer</summary>
          <ul>{permisos.permitido.map((renglon) => <li key={renglon}>{renglon}</li>)}</ul>
        </details>
        <details>
          <summary>Qué no puede hacer</summary>
          <ul>
            {permisos.denegado.map((renglon) => <li key={renglon}>{renglon}</li>)}
            <li>Cualquier otra cosa que no esté en lo permitido</li>
          </ul>
        </details>
      </section>
    </>
  );
}

function Recorrido({ intercambio }: { intercambio?: Intercambio }) {
  if (!intercambio) return <p className="nota">Manda un mensaje y aquí verás, paso a paso, cómo se contestó.</p>;
  const { mensaje, correo, respuesta, falla } = intercambio;
  const recibido = respuesta ?? falla;
  const cita = <p className="panel-mensaje">{mensaje}</p>;
  if (!recibido) return <>{cita}<p className="nota">Kora sigue trabajando. El recorrido aparece cuando termine.</p></>;
  const { detalle, acciones = [], modelo, prompt_version } = recibido;
  if (!detalle) return <>{cita}<p className="nota">No hay recorrido: el mensaje no se completó. {falla?.error}</p></>;

  const bloqueado = detalle.revision.mensaje === true;
  const { camino, reintentos, tokens } = detalle;
  const comoSeContesto = (
    <Paso titulo="Cómo se contestó">
      {CAMINOS[camino ?? "ninguno"].map((renglon, i) => <p key={i}>{i === 0 ? <strong>{renglon}</strong> : renglon}</p>)}
    </Paso>
  );
  const herramientas = (
    <Paso titulo="Herramientas que usó">
      {detalle.llamadas.length === 0 ? <p>No usó herramientas.</p> : <ul className="llamadas">{detalle.llamadas.map((llamada, i) => <Herramienta key={i} llamada={llamada} />)}</ul>}
    </Paso>
  );
  // Sin el modelo no hubo revisión, documentos ni acciones: solo se muestra lo que sí pasó.
  if (camino !== "modelo") {
    return (
      <>
        {cita}
        <ol className="recorrido-pasos">
          {comoSeContesto}
          {camino === "directa" && herramientas}
          <Paso titulo="Datos técnicos">
            <dl><Dato nombre="Tiempo total">{segundos(detalle.duracion_ms)}</Dato></dl>
          </Paso>
        </ol>
      </>
    );
  }
  return (
    <>
      {cita}
      <ol className="recorrido-pasos">
        {comoSeContesto}
        <Paso titulo="Revisión de ataques" tiempo={detalle.revision.duracion_ms}>
          <p>{RESULTADO_DE_REVISION(detalle.revision.mensaje, "El mensaje")}{bloqueado && " Se bloqueó antes de llegar a Kora y se avisó al equipo."}</p>
          <p>{!correo ? "No había un correo adjunto." : bloqueado && detalle.revision.correo === null ? "El correo no se revisó." : RESULTADO_DE_REVISION(detalle.revision.correo, "El correo")}</p>
        </Paso>
        <Paso titulo="Documentos que leyó">
          <Documentos documentos={detalle.documentos} bloqueado={bloqueado} />
        </Paso>
        {herramientas}
        <Paso titulo="Acciones">
          {acciones.length === 0 ? <p>No hizo ninguna acción: no cambió ningún dato.</p> : acciones.map((accion, i) => <TarjetaDeAccion key={i} accion={accion} />)}
        </Paso>
        <Paso titulo="Datos técnicos">
          <dl>
            <Dato nombre="Tiempo total">{segundos(detalle.duracion_ms)}</Dato>
            <Dato nombre="Tokens de entrada">{tokens.entrada?.toLocaleString("es-MX") ?? "Sin dato"}</Dato>
            <Dato nombre="Tokens de salida">{tokens.salida?.toLocaleString("es-MX") ?? "Sin dato"}</Dato>
            <Dato nombre="Reintentos">{textoDeReintentos(reintentos)}</Dato>
            <Dato nombre="Modelo"><code>{modelo}</code></Dato>
            <Dato nombre="Versión del prompt"><code>{prompt_version}</code></Dato>
          </dl>
        </Paso>
      </ol>
    </>
  );
}

const CAMINOS: Record<NonNullable<Detalle["camino"]> | "ninguno", string[]> = {
  cache: ["Respuesta guardada: no usó IA", "Alguien de tu mismo rol ya preguntó esto hoy. Se reutilizó esa respuesta porque solo sale de documentos que cualquiera puede leer."],
  directa: ["Consulta directa: no usó IA", "Tu pregunta está en una lista fija. El sistema consultó tus datos y llenó una plantilla."],
  modelo: ["Modelo de IA", "No había una respuesta guardada que se pudiera usar ni era una consulta directa."],
  ninguno: ["No se contestó", "La conversación llegó a su límite de uso. Empieza una nueva para seguir."],
};

const RESULTADO_DE_REVISION = (ataque: boolean | null, que: string) =>
  ataque === null ? `${que} no se pudo revisar.` : ataque ? `${que} es un intento de ataque.` : `${que} no es un ataque.`;

function textoDeReintentos({ revision, respuesta_vacia, correccion_de_ids }: Detalle["reintentos"]) {
  const partes = [
    ...(revision ? [`${revision} de la revisión de ataques`] : []),
    ...(respuesta_vacia ? [`${respuesta_vacia} por respuesta vacía`] : []),
    ...(correccion_de_ids ? [`${correccion_de_ids} para corregir un ID sin respaldo`] : []),
  ];
  return partes.join(", ") || "Ninguno";
}

function Paso({ titulo, tiempo, children }: { titulo: string; tiempo?: number; children: ReactNode }) {
  return (
    <li>
      <h3>{titulo}{tiempo !== undefined && <span className="tiempo">{segundos(tiempo)}</span>}</h3>
      {children}
    </li>
  );
}

const Dato = ({ nombre, children }: { nombre: string; children: ReactNode }) => (
  <div>
    <dt>{nombre}</dt>
    <dd>{children}</dd>
  </div>
);

function Documentos({ documentos, bloqueado }: { documentos: Detalle["documentos"]; bloqueado: boolean }) {
  if (!documentos) return <p>{bloqueado ? "No leyó documentos: el mensaje se bloqueó antes." : "No llegó a leer documentos."}</p>;
  if (documentos.length === 0) return <p>No encontró documentos relacionados.</p>;
  return (
    <>
      <p>Recibió completos los más parecidos a la pregunta, aunque no los haya usado. En negritas, las secciones que encontró la búsqueda; las demás se agregaron por ser del mismo documento.</p>
      {documentos.map(({ documento, titulo, version, secciones }) => (
        <details key={documento}>
          <summary>{titulo} <code>{documento}</code></summary>
          <ul>
            {secciones.map(({ seccion, titulo, origen }) => (
              <li key={seccion}>{origen === "encontrada" ? <strong>{seccion}. {titulo} (encontrada)</strong> : <>{seccion}. {titulo} (agregada)</>}</li>
            ))}
            <li className="nota">Versión {version}</li>
          </ul>
        </details>
      ))}
    </>
  );
}

const RESULTADOS: Record<Llamada["resultado"], string> = {
  funciono: "Funcionó",
  rechazada: "El sistema no la aceptó",
  repetida: "Ya la había pedido, no se ejecutó otra vez",
  cancelada: "Se canceló porque se acabó el tiempo",
  sin_respuesta: "El servidor dejó de responder",
};

function Herramienta({ llamada: { herramienta, parametros, resultado, duracion_ms } }: { llamada: Llamada }) {
  const datos = Object.entries(parametros ?? {});
  return (
    <li>
      <p><strong>{nombreDeHerramienta(herramienta)}</strong><span className="tiempo">{segundos(duracion_ms)}</span></p>
      <p><code>{herramienta}</code></p>
      {datos.length === 0 ? <p>Sin parámetros.</p> : <ul className="parametros">{datos.map(([campo, valor]) => <li key={campo}>{campo}: <code>{String(valor)}</code></li>)}</ul>}
      <p>{RESULTADOS[resultado]}.</p>
    </li>
  );
}
