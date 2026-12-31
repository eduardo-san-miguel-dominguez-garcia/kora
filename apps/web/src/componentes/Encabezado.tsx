import type { Usuario } from "../api.ts";
import { ROLES } from "../textos.ts";

type Props = {
  usuarios: Usuario[];
  usuario?: Usuario;
  ocupada: boolean;
  panelAbierto: boolean;
  alCambiarUsuario: (id: string) => void;
  alEmpezarDeNuevo: () => void;
  alCambiarPanel: () => void;
};

// Mientras Kora trabaja no se cambia de usuario ni de conversación: se perdería la confirmación de una acción.
export function Encabezado({ usuarios, usuario, ocupada, panelAbierto, alCambiarUsuario, alEmpezarDeNuevo, alCambiarPanel }: Props) {
  const roles = [...new Set(usuarios.map(({ rol }) => rol))];
  const espera = ocupada ? "Espera a que Kora termine de responder" : undefined;
  return (
    <header className="encabezado">
      <div className="marca">
        <img src="/icono.svg" alt="" width="34" height="34" />
        <h1>
          Rutalia <span>Kora</span>
        </h1>
        <p className="etiqueta">Demo con datos ficticios</p>
      </div>
      <div className="controles">
        <label>
          <span>Usuario</span>
          <select value={usuario?.id ?? ""} disabled={ocupada || !usuario} title={espera} onChange={(evento) => alCambiarUsuario(evento.target.value)}>
            {!usuario && <option value="">Sin conexión</option>}
            {roles.map((rol) => (
              <optgroup key={rol} label={ROLES[rol]}>
                {usuarios.filter((otro) => otro.rol === rol).map(({ id, nombre }) => (
                  <option key={id} value={id}>{`${nombre} · ${rol === "rh" ? "RH" : ROLES[rol]}`}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <button type="button" disabled={ocupada} title={espera} onClick={alEmpezarDeNuevo}>Nueva conversación</button>
        <button type="button" aria-expanded={panelAbierto} onClick={alCambiarPanel}>{panelAbierto ? "Ocultar panel" : "Ver panel"}</button>
      </div>
    </header>
  );
}
