// La confirmación oficial de una acción, como una guía de envío. Solo usa "acciones": nada sale del texto de Kora.
import type { Accion } from "../api.ts";
import { ESTADOS, nombreDeHerramienta } from "../textos.ts";

export function TarjetaDeAccion({ accion }: { accion: Accion }) {
  const estado = ESTADOS[accion.estado];
  return (
    <section className={`guia guia-${accion.estado}`} aria-label={`Confirmación del sistema: ${estado}`}>
      <header>
        <span>{nombreDeHerramienta(accion.herramienta)}</span>
        <strong className="sello">{estado}</strong>
      </header>
      <div className="guia-id">
        <span>{accion.id && /^\d+$/.test(accion.id) ? "Aviso" : "ID"}</span>
        <code>{accion.id ?? "Sin registro"}</code>
      </div>
      <p>{accion.texto}</p>
      <footer>Confirmado por el sistema de Rutalia</footer>
    </section>
  );
}
