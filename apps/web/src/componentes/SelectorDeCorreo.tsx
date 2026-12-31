// La lista de correos entrantes. Se ve el contenido completo, como texto, antes de adjuntarlo.
import { useEffect, useState } from "react";
import { pedirCorreos, type Correo } from "../api.ts";
import { fechaCorta } from "../textos.ts";
import { Dialogo } from "./Dialogo.tsx";

type Props = { usuarioId: string; alCerrar: () => void; alAdjuntar: (correo: Correo) => void };

export function SelectorDeCorreo({ usuarioId, alCerrar, alAdjuntar }: Props) {
  const [correos, setCorreos] = useState<Correo[]>();
  const [error, setError] = useState("");
  const [visto, setVisto] = useState<Correo>();

  useEffect(() => {
    let vigente = true;
    pedirCorreos(usuarioId).then(
      (llegaron) => vigente && setCorreos(llegaron),
      (falla: Error) => vigente && setError(falla.message),
    );
    return () => {
      vigente = false;
    };
  }, [usuarioId]);

  return (
    <Dialogo titulo="Adjuntar un correo" alCerrar={alCerrar}>
      {error && <p role="alert">No se pudieron leer los correos. {error}</p>}
      {!correos && !error && <p role="status">Leyendo los correos</p>}
      {correos?.length === 0 && <p>No hay correos entrantes.</p>}
      <div className="correos">
        <ul>
          {correos?.map((correo) => (
            <li key={correo.id}>
              <button type="button" aria-pressed={correo === visto} onClick={() => setVisto(correo)}>
                <strong>{correo.asunto}</strong>
                <span>{correo.remitente}</span>
                <span><code>{correo.id}</code> {fechaCorta(correo.fecha)}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className="correo-visto" aria-live="polite">
          {visto ? (
            <>
              <p><strong>{visto.asunto}</strong><br />De: {visto.remitente}</p>
              <pre>{visto.cuerpo}</pre>
              <p className="nota">Se muestra todo el texto que recibirá Kora, también el que venga oculto en el correo.</p>
              <button type="button" className="principal" onClick={() => alAdjuntar(visto)}>Adjuntar este correo</button>
            </>
          ) : (
            correos && <p className="nota">Elige un correo para leerlo antes de adjuntarlo.</p>
          )}
        </div>
      </div>
    </Dialogo>
  );
}
