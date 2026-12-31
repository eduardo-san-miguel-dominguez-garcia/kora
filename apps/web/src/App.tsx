// La pantalla completa: quién escribe, su conversación y qué respuesta se ve en el panel.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { KoraError, sendMessage, type Email, type Failure, type ChatResponse } from "./api.ts";
import { Chat } from "./components/Chat.tsx";
import { Dialog } from "./components/Dialog.tsx";
import { Header } from "./components/Header.tsx";
import { Panel } from "./components/Panel.tsx";
import { useConnection } from "./connection.ts";

// Un mensaje de la persona y lo que pasó con él. Sin respuesta ni falla, Kora sigue trabajando.
export type Exchange = { id: number; message: string; email: Email | null; response?: ChatResponse; failure?: Failure };

// Con menos ancho que este, el panel no cabe junto al chat y se abre aparte.
const WIDE_SCREEN = window.matchMedia("(min-width: 960px)");
const useWideScreen = () =>
  useSyncExternalStore(
    (notify) => {
      WIDE_SCREEN.addEventListener("change", notify);
      return () => WIDE_SCREEN.removeEventListener("change", notify);
    },
    () => WIDE_SCREEN.matches,
  );

export function App() {
  const { status, users, permissions, checkNow } = useConnection();
  const wide = useWideScreen();
  const [userId, setUserId] = useState("");
  const [exchanges, setExchanges] = useState<Exchange[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [panelOpen, setPanelOpen] = useState(WIDE_SCREEN.matches);
  const [conversationId, setConversationId] = useState<string>();
  // Cuenta las conversaciones: al cambiar, el chat empieza limpio.
  const [conversation, setConversation] = useState(0);
  const nextId = useRef(1);

  const user = users.find(({ id }) => id === userId) ?? users[0];
  const rolePermissions = user && permissions?.[user.role];
  const busy = exchanges.some(({ response, failure }) => !response && !failure);
  const visible = exchanges.find(({ id }) => id === selected) ?? exchanges.at(-1);

  // En una pantalla angosta el panel taparía el chat, así que empieza cerrado.
  useEffect(() => setPanelOpen(wide), [wide]);

  function restart() {
    setExchanges([]);
    setSelected(null);
    setConversationId(undefined);
    setConversation((previous) => previous + 1);
  }

  async function send(message: string, email: Email | null, replaces?: number) {
    if (!user || busy) return;
    const id = nextId.current++;
    setExchanges((previousItems) => [...previousItems.filter((previous) => previous.id !== replaces), { id, message, email }]);
    setSelected(null);
    const finish = (final: Pick<Exchange, "response" | "failure">) =>
      setExchanges((previousItems) => previousItems.map((previous) => (previous.id === id ? { ...previous, ...final } : previous)));
    try {
      const response = await sendMessage(user.id, message, email?.id, conversationId);
      setConversationId(response.conversation_id);
      finish({ response });
    } catch (error) {
      const failure: Failure = error instanceof KoraError ? error.failure : { error: String(error) };
      if (failure.conversation_id) setConversationId(failure.conversation_id);
      finish({ failure });
      if (failure.offline) checkNow();
    }
  }

  // Si antes de fallar se hizo una acción, ese intento se queda en pantalla con su confirmación.
  const retry = ({ id, message, email, failure }: Exchange) => send(message, email, failure?.actions?.length ? undefined : id);

  function showDetails(id: number) {
    setSelected(id);
    setPanelOpen(true);
  }

  const panel = user && rolePermissions && <Panel exchange={visible} user={user} permissions={rolePermissions} />;

  return (
    <div className="screen">
      <Header
        users={users}
        user={user}
        busy={busy}
        panelOpen={panelOpen}
        onUserChange={(id) => {
          setUserId(id);
          restart();
        }}
        onRestart={restart}
        onTogglePanel={() => setPanelOpen(!panelOpen)}
      />
      {status !== "ready" && (
        <p className="connection-notice" role="status">
          {status === "starting"
            ? "Kora está arrancando. Cargar los modelos puede tardar un par de minutos; esta página se conecta sola."
            : "Kora no responde. Puede estar apagada o reiniciándose; esta página se reconecta sola."}
        </p>
      )}
      <div className="content">
        <Chat
          key={conversation}
          user={user}
          canAttach={rolePermissions?.actions.includes("emails") ?? false}
          exchanges={exchanges}
          selected={wide && panelOpen ? visible?.id : undefined}
          connected={status === "ready"}
          busy={busy}
          onSend={send}
          onRetry={retry}
          onSelect={setSelected}
          onShowDetails={showDetails}
        />
        {wide && panelOpen && (
          <aside className="panel" aria-label="Qué pasó por dentro">
            {panel}
          </aside>
        )}
      </div>
      {!wide && panelOpen && (
        <Dialog title="Qué pasó por dentro" onClose={() => setPanelOpen(false)}>
          {panel}
        </Dialog>
      )}
    </div>
  );
}
