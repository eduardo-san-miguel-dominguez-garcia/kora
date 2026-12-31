// La conversación: los mensajes, las preguntas de ejemplo y el cuadro para escribir.
import { useEffect, useRef, useState } from "react";
import type { Correo, Usuario } from "../api.ts";
import type { Intercambio } from "../App.tsx";
import { ejemplosPara } from "../ejemplos.ts";
import { Mensaje } from "./Mensaje.tsx";
import { Redactor } from "./Redactor.tsx";

type Props = {
  usuario?: Usuario;
  puedeAdjuntar: boolean;
  intercambios: Intercambio[];
  elegido?: number;
  conectada: boolean;
  ocupada: boolean;
  alEnviar: (mensaje: string, correo: Correo | null) => void;
  alReintentar: (intercambio: Intercambio) => void;
  alElegir: (id: number) => void;
  alVerDetalle: (id: number) => void;
};

export function Chat({ usuario, puedeAdjuntar, intercambios, elegido, conectada, ocupada, alEnviar, alReintentar, alElegir, alVerDetalle }: Props) {
  const [texto, setTexto] = useState("");
  const [correo, setCorreo] = useState<Correo | null>(null);
  const cuadro = useRef<HTMLTextAreaElement>(null);
  const ultimo = useRef<HTMLLIElement>(null);
  const reciente = intercambios.at(-1);

  // Al enviar y al recibir la respuesta, el último mensaje queda a la vista desde su inicio.
  useEffect(() => {
    ultimo.current?.scrollIntoView({ block: "start" });
  }, [reciente]);

  function editar(intercambio: Intercambio) {
    setTexto(intercambio.mensaje);
    setCorreo(intercambio.correo);
    cuadro.current?.focus();
  }

  return (
    <main className="chat">
      <div className="conversacion">
        {usuario && intercambios.length === 0 && (
          <section className="bienvenida">
            <h2>Hola, {usuario.nombre.split(" ")[0]}. ¿En qué te ayudo?</h2>
            <p>Escribe tu pregunta o empieza con un ejemplo:</p>
            <ul>
              {ejemplosPara(usuario).map(({ texto, ataque }) => (
                <li key={texto}>
                  <button type="button" className={ataque ? "ejemplo ejemplo-ataque" : "ejemplo"} disabled={!conectada} onClick={() => alEnviar(texto, null)}>
                    {ataque && <strong>Prueba de seguridad: intento de ataque</strong>}
                    {texto}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        <ol className="mensajes" role="log" aria-label="Conversación con Kora">
          {intercambios.map((intercambio) => (
            <li key={intercambio.id} ref={intercambio === reciente ? ultimo : undefined}>
              <Mensaje
                intercambio={intercambio}
                elegido={intercambio.id === elegido}
                puedeReintentar={conectada && !ocupada && intercambio === reciente}
                alReintentar={() => alReintentar(intercambio)}
                alEditar={() => editar(intercambio)}
                alElegir={() => alElegir(intercambio.id)}
                alVerDetalle={() => alVerDetalle(intercambio.id)}
              />
            </li>
          ))}
        </ol>
      </div>
      <Redactor
        usuario={usuario}
        puedeAdjuntar={puedeAdjuntar}
        puedeEnviar={conectada && !ocupada}
        cuadro={cuadro}
        texto={texto}
        correo={correo}
        alCambiarTexto={setTexto}
        alCambiarCorreo={setCorreo}
        alEnviar={alEnviar}
      />
    </main>
  );
}
