// Una ventana sobre la pantalla. El navegador se encarga del foco, de la tecla Esc y de bloquear lo de atrás.
import { useId, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // Se cierra antes de quitarla de la página: así el foco regresa a donde estaba.
  useLayoutEffect(() => {
    const current = dialog.current!;
    current.showModal();
    return () => current.close();
  }, []);

  // Un clic fuera de la ventana llega directo al <dialog>, no a su contenido.
  const closeIfOutside = (event: MouseEvent) => {
    if (event.target === dialog.current) onClose();
  };

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={closeIfOutside}>
      <div className="dialog">
        <header>
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="secondary" onClick={onClose}>Cerrar</button>
        </header>
        <div className="dialog-content">{children}</div>
      </div>
    </dialog>
  );
}
