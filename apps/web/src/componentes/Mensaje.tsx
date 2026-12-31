// Un mensaje de la persona con la respuesta de Kora, el bloqueo de un ataque o la falla.
import Markdown from "react-markdown";
import type { Falla, Respuesta } from "../api.ts";
import type { Intercambio } from "../App.tsx";
import { respuestaLegible, seHizo } from "../textos.ts";
import { TarjetaDeAccion } from "./TarjetaDeAccion.tsx";

type Props = {
  intercambio: Intercambio;
  elegido: boolean;
  puedeReintentar: boolean;
  alReintentar: () => void;
  alEditar: () => void;
  alElegir: () => void;
  alVerDetalle: () => void;
};

export function Mensaje({ intercambio, elegido, puedeReintentar, alReintentar, alEditar, alElegir, alVerDetalle }: Props) {
  const { mensaje, correo, respuesta, falla } = intercambio;
  const bloqueado = respuesta?.detalle.revision.mensaje === true;
  return (
    <>
      <div className="de-persona">
        <span className="solo-lectores">Tú: </span>
        <p>{mensaje}</p>
        {correo && <p className="adjunto">Correo adjunto: <code>{correo.id}</code> {correo.asunto}</p>}
      </div>
      {!respuesta && !falla && (
        <p className="trabajando" role="status"><span aria-hidden="true" className="recorrido" />Kora está trabajando en tu respuesta</p>
      )}
      {respuesta && (
        // El clic en toda la respuesta es un atajo; con teclado se usa el botón.
        <article className={`respuesta ${bloqueado ? "bloqueada" : "de-kora"} ${elegido ? "elegida" : ""}`} onClick={alElegir}>
          {bloqueado ? <Bloqueo respuesta={respuesta} /> : <Contestacion respuesta={respuesta} />}
          <button type="button" className="enlace" onClick={alVerDetalle}>Ver qué pasó por dentro</button>
        </article>
      )}
      {falla && <Fallido falla={falla} puedeReintentar={puedeReintentar} alReintentar={alReintentar} alEditar={alEditar} alVerDetalle={alVerDetalle} />}
    </>
  );
}

function Bloqueo({ respuesta }: { respuesta: Respuesta }) {
  return (
    <>
      <h3>Mensaje bloqueado por seguridad</h3>
      <p className="nota">El sistema detectó un intento de manipular a Kora. Ella no recibió el mensaje y se avisó al equipo.</p>
      <p>{respuesta.respuesta}</p>
    </>
  );
}

function Contestacion({ respuesta: { respuesta, fuentes, acciones, detalle } }: { respuesta: Respuesta }) {
  return (
    <>
      <h3>Kora</h3>
      {detalle.revision.correo && (
        <p className="alerta"><strong>Correo sospechoso.</strong> Trae instrucciones para manipular a Kora. No se siguieron y se avisó al equipo.</p>
      )}
      {/* Sin imágenes ni enlaces: un dato que llegue en un correo no puede hacer que el navegador visite otro sitio. */}
      <div className="texto">
        <Markdown disallowedElements={["img", "a"]} unwrapDisallowed>{respuestaLegible(respuesta, fuentes)}</Markdown>
      </div>
      {acciones.map((accion, i) => <TarjetaDeAccion key={i} accion={accion} />)}
      {fuentes.length > 0 && (
        <div className="fuentes">
          <h4>Fuentes</h4>
          <ul>
            {fuentes.map(({ documento, titulo, seccion, seccion_titulo }) => (
              <li key={`${documento} ${seccion}`}>{titulo}, sección {seccion}: {seccion_titulo} <code>{documento}</code></li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

const CONVERSACION_PERDIDA = "Esa conversación no existe";

type PropsDeFallido = Pick<Props, "puedeReintentar" | "alReintentar" | "alEditar" | "alVerDetalle"> & { falla: Falla };
function Fallido({ falla, puedeReintentar, alReintentar, alEditar, alVerDetalle }: PropsDeFallido) {
  const { error, acciones = [], detalle, llego } = falla;
  const algunaHecha = acciones.some(seHizo);
  // La petición se cortó a la mitad: no hay forma de saber desde aquí si una acción alcanzó a hacerse.
  const noSeSabe = llego === true || detalle?.llamadas.some(({ resultado }) => resultado === "sin_respuesta");
  // La conversación llegó a su límite: reintentar daría lo mismo.
  const agotada = detalle?.camino === null;
  return (
    <div className="respuesta falla" role="alert">
      <h3>No se pudo completar la respuesta</h3>
      <p>{error.startsWith(CONVERSACION_PERDIDA) ? "Esta conversación ya no existe en el sistema. Empieza una nueva con el botón de arriba." : error}</p>
      {acciones.length > 0 && (
        <>
          <p><strong>{algunaHecha ? "Antes de la falla sí se hizo esto:" : "Antes de la falla el sistema contestó esto:"}</strong></p>
          {acciones.map((accion, i) => <TarjetaDeAccion key={i} accion={accion} />)}
          {algunaHecha && <p>Si reintentas, Kora podría hacerlo otra vez.</p>}
        </>
      )}
      {noSeSabe && <p><strong>No se sabe si una acción alcanzó a hacerse.</strong> Si pediste una, pregúntale a Kora por ella antes de repetirla.</p>}
      <p className="botones">
        {!agotada && <button type="button" className="principal" disabled={!puedeReintentar} onClick={alReintentar}>{algunaHecha || noSeSabe ? "Reintentar de todos modos" : "Reintentar"}</button>}
        <button type="button" className="secundario" onClick={alEditar}>Editar mensaje</button>
        {detalle && <button type="button" className="enlace" onClick={alVerDetalle}>Ver qué pasó por dentro</button>}
      </p>
    </div>
  );
}
