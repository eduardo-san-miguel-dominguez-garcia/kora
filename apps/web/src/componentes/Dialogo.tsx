// Una ventana sobre la pantalla. El navegador se encarga del foco, de la tecla Esc y de bloquear lo de atrás.
import { useId, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";

export function Dialogo({ titulo, alCerrar, children }: { titulo: string; alCerrar: () => void; children: ReactNode }) {
  const ventana = useRef<HTMLDialogElement>(null);
  const idDelTitulo = useId();

  // Se cierra antes de quitarla de la página: así el foco regresa a donde estaba.
  useLayoutEffect(() => {
    const actual = ventana.current!;
    actual.showModal();
    return () => actual.close();
  }, []);

  // Un clic fuera de la ventana llega directo al <dialog>, no a su contenido.
  const cerrarSiEsAfuera = (evento: MouseEvent) => {
    if (evento.target === ventana.current) alCerrar();
  };

  return (
    <dialog ref={ventana} aria-labelledby={idDelTitulo} onCancel={(evento) => { evento.preventDefault(); alCerrar(); }} onClick={cerrarSiEsAfuera}>
      <div className="dialogo">
        <header>
          <h2 id={idDelTitulo}>{titulo}</h2>
          <button type="button" className="secundario" onClick={alCerrar}>Cerrar</button>
        </header>
        <div className="dialogo-contenido">{children}</div>
      </div>
    </dialog>
  );
}
