import type { User } from "../api.ts";
import { ROLES } from "../labels.ts";

type Props = {
  users: User[];
  user?: User;
  busy: boolean;
  panelOpen: boolean;
  onUserChange: (id: string) => void;
  onRestart: () => void;
  onTogglePanel: () => void;
};

// Mientras Kora trabaja no se cambia de usuario ni de conversación: se perdería la confirmación de una acción.
export function Header({ users, user, busy, panelOpen, onUserChange, onRestart, onTogglePanel }: Props) {
  const roles = [...new Set(users.map(({ role }) => role))];
  const waitTitle = busy ? "Espera a que Kora termine de responder" : undefined;
  return (
    <header className="header">
      <div className="brand">
        <img src="/icon.svg" alt="" width="34" height="34" />
        <h1>
          Rutalia <span>Kora</span>
        </h1>
        <p className="badge">Demo con datos ficticios</p>
      </div>
      <div className="controls">
        <label>
          <span>Usuario</span>
          <select value={user?.id ?? ""} disabled={busy || !user} title={waitTitle} onChange={(event) => onUserChange(event.target.value)}>
            {!user && <option value="">Sin conexión</option>}
            {roles.map((role) => (
              <optgroup key={role} label={ROLES[role]}>
                {users.filter((other) => other.role === role).map(({ id, name }) => (
                  <option key={id} value={id}>{`${name} · ${role === "hr" ? "RH" : ROLES[role]}`}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <button type="button" disabled={busy} title={waitTitle} onClick={onRestart}>Nueva conversación</button>
        <button type="button" aria-expanded={panelOpen} onClick={onTogglePanel}>{panelOpen ? "Ocultar panel" : "Ver panel"}</button>
      </div>
    </header>
  );
}
