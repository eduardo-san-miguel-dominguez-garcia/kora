// El cuadro para escribir, con el correo adjunto si el rol puede usarlo.
import { useId, useState, type KeyboardEvent, type RefObject, type SubmitEvent } from "react";
import type { Correo, Usuario } from "../api.ts";
import { SelectorDeCorreo } from "./SelectorDeCorreo.tsx";

type Props = {
  usuario?: Usuario;
  puedeAdjuntar: boolean;
  puedeEnviar: boolean;
  cuadro: RefObject<HTMLTextAreaElement | null>;
  texto: string;
  correo: Correo | null;
  alCambiarTexto: (texto: string) => void;
  alCambiarCorreo: (correo: Correo | null) => void;
  alEnviar: (mensaje: string, correo: Correo | null) => void;
};

export function Redactor({ usuario, puedeAdjuntar, puedeEnviar, cuadro, texto, correo, alCambiarTexto, alCambiarCorreo, alEnviar }: Props) {
  const [eligiendo, setEligiendo] = useState(false);
  const id = useId();
  const listo = puedeEnviar && texto.trim() !== "";

  function enviar(evento?: SubmitEvent) {
    evento?.preventDefault();
    if (!listo) return;
    alEnviar(texto.trim(), correo);
    alCambiarTexto("");
    alCambiarCorreo(null);
    cuadro.current?.focus();
  }

  function alPresionar(evento: KeyboardEvent) {
    if (evento.key !== "Enter" || evento.shiftKey) return;
    evento.preventDefault();
    // Con un teclado que compone letras, ese Enter confirma la letra y no envía. 229 es para Safari.
    if (!evento.nativeEvent.isComposing && evento.keyCode !== 229) enviar();
  }

  return (
    <form className="redactor" onSubmit={enviar}>
      {correo && (
        <p className="adjunto">
          Correo adjunto: <code>{correo.id}</code> {correo.asunto}
          <button type="button" className="enlace" onClick={() => alCambiarCorreo(null)}>Quitar</button>
        </p>
      )}
      <label className="solo-lectores" htmlFor={id}>Mensaje para Kora</label>
      <textarea
        id={id}
        ref={cuadro}
        rows={2}
        value={texto}
        placeholder={correo ? "¿Qué hacemos con este correo? Por ejemplo: resúmelo" : "Escribe tu mensaje"}
        onChange={(evento) => alCambiarTexto(evento.target.value)}
        onKeyDown={alPresionar}
      />
      <div className="botones">
        <span className="ayuda">Enter envía, Shift + Enter hace un salto de línea</span>
        {puedeAdjuntar && <button type="button" className="secundario" onClick={() => setEligiendo(true)}>{correo ? "Cambiar correo" : "Adjuntar correo"}</button>}
        <button type="submit" className="principal" disabled={!listo}>Enviar</button>
      </div>
      {eligiendo && usuario && (
        <SelectorDeCorreo
          usuarioId={usuario.id}
          alCerrar={() => setEligiendo(false)}
          alAdjuntar={(elegido) => {
            alCambiarCorreo(elegido);
            setEligiendo(false);
          }}
        />
      )}
    </form>
  );
}
