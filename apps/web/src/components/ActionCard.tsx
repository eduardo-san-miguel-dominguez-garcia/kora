// La confirmación oficial de una acción, como una guía de envío. Solo usa "actions": nada sale del texto de Kora.
import type { Action } from "../api.ts";
import { STATUSES, toolLabel } from "../labels.ts";

export function ActionCard({ action }: { action: Action }) {
  const status = STATUSES[action.status];
  return (
    <section className={`waybill waybill-${action.status}`} aria-label={`Confirmación del sistema: ${status}`}>
      <header>
        <span>{toolLabel(action.tool)}</span>
        <strong className="stamp">{status}</strong>
      </header>
      <div className="waybill-id">
        <span>{action.id && /^\d+$/.test(action.id) ? "Aviso" : "ID"}</span>
        <code>{action.id ?? "Sin registro"}</code>
      </div>
      <p>{action.text}</p>
      <footer>Confirmado por el sistema de Rutalia</footer>
    </section>
  );
}
