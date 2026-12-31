// La pantalla completa: quién escribe, su conversación y qué respuesta se ve en el panel.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ErrorDeKora, mandarMensaje, type Correo, type Falla, type Respuesta } from "./api.ts";
import { Chat } from "./componentes/Chat.tsx";
import { Dialogo } from "./componentes/Dialogo.tsx";
import { Encabezado } from "./componentes/Encabezado.tsx";
import { Panel } from "./componentes/Panel.tsx";
import { useConexion } from "./conexion.ts";

// Un mensaje de la persona y lo que pasó con él. Sin respuesta ni falla, Kora sigue trabajando.
export type Intercambio = { id: number; mensaje: string; correo: Correo | null; respuesta?: Respuesta; falla?: Falla };

// Con menos ancho que este, el panel no cabe junto al chat y se abre aparte.
const PANTALLA_ANCHA = window.matchMedia("(min-width: 960px)");
const usePantallaAncha = () =>
  useSyncExternalStore(
    (avisar) => {
      PANTALLA_ANCHA.addEventListener("change", avisar);
      return () => PANTALLA_ANCHA.removeEventListener("change", avisar);
    },
    () => PANTALLA_ANCHA.matches,
  );

export function App() {
  const { estado, usuarios, permisos, revisarAhora } = useConexion();
  const ancha = usePantallaAncha();
  const [usuarioId, setUsuarioId] = useState("");
  const [intercambios, setIntercambios] = useState<Intercambio[]>([]);
  const [elegido, setElegido] = useState<number | null>(null);
  const [panelAbierto, setPanelAbierto] = useState(PANTALLA_ANCHA.matches);
  const [conversacionId, setConversacionId] = useState<string>();
  // Cuenta las conversaciones: al cambiar, el chat empieza limpio.
  const [conversacion, setConversacion] = useState(0);
  const siguienteId = useRef(1);

  const usuario = usuarios.find(({ id }) => id === usuarioId) ?? usuarios[0];
  const permisosDelRol = usuario && permisos?.[usuario.rol];
  const ocupada = intercambios.some(({ respuesta, falla }) => !respuesta && !falla);
  const visible = intercambios.find(({ id }) => id === elegido) ?? intercambios.at(-1);

  // En una pantalla angosta el panel taparía el chat, así que empieza cerrado.
  useEffect(() => setPanelAbierto(ancha), [ancha]);

  function empezarDeNuevo() {
    setIntercambios([]);
    setElegido(null);
    setConversacionId(undefined);
    setConversacion((anterior) => anterior + 1);
  }

  async function enviar(mensaje: string, correo: Correo | null, reemplaza?: number) {
    if (!usuario || ocupada) return;
    const id = siguienteId.current++;
    setIntercambios((anteriores) => [...anteriores.filter((anterior) => anterior.id !== reemplaza), { id, mensaje, correo }]);
    setElegido(null);
    const terminar = (final: Pick<Intercambio, "respuesta" | "falla">) =>
      setIntercambios((anteriores) => anteriores.map((anterior) => (anterior.id === id ? { ...anterior, ...final } : anterior)));
    try {
      const respuesta = await mandarMensaje(usuario.id, mensaje, correo?.id, conversacionId);
      setConversacionId(respuesta.conversacion_id);
      terminar({ respuesta });
    } catch (error) {
      const falla: Falla = error instanceof ErrorDeKora ? error.falla : { error: String(error) };
      if (falla.conversacion_id) setConversacionId(falla.conversacion_id);
      terminar({ falla });
      if (falla.sin_conexion) revisarAhora();
    }
  }

  // Si antes de fallar se hizo una acción, ese intento se queda en pantalla con su confirmación.
  const reintentar = ({ id, mensaje, correo, falla }: Intercambio) => enviar(mensaje, correo, falla?.acciones?.length ? undefined : id);

  function verDetalle(id: number) {
    setElegido(id);
    setPanelAbierto(true);
  }

  const panel = usuario && permisosDelRol && <Panel intercambio={visible} usuario={usuario} permisos={permisosDelRol} />;

  return (
    <div className="pantalla">
      <Encabezado
        usuarios={usuarios}
        usuario={usuario}
        ocupada={ocupada}
        panelAbierto={panelAbierto}
        alCambiarUsuario={(id) => {
          setUsuarioId(id);
          empezarDeNuevo();
        }}
        alEmpezarDeNuevo={empezarDeNuevo}
        alCambiarPanel={() => setPanelAbierto(!panelAbierto)}
      />
      {estado !== "lista" && (
        <p className="aviso-conexion" role="status">
          {estado === "arrancando"
            ? "Kora está arrancando. Cargar los modelos puede tardar un par de minutos; esta página se conecta sola."
            : "Kora no responde. Puede estar apagada o reiniciándose; esta página se reconecta sola."}
        </p>
      )}
      <div className="cuerpo">
        <Chat
          key={conversacion}
          usuario={usuario}
          puedeAdjuntar={permisosDelRol?.acciones.includes("correos") ?? false}
          intercambios={intercambios}
          elegido={ancha && panelAbierto ? visible?.id : undefined}
          conectada={estado === "lista"}
          ocupada={ocupada}
          alEnviar={enviar}
          alReintentar={reintentar}
          alElegir={setElegido}
          alVerDetalle={verDetalle}
        />
        {ancha && panelAbierto && (
          <aside className="panel" aria-label="Qué pasó por dentro">
            {panel}
          </aside>
        )}
      </div>
      {!ancha && panelAbierto && (
        <Dialogo titulo="Qué pasó por dentro" alCerrar={() => setPanelAbierto(false)}>
          {panel}
        </Dialogo>
      )}
    </div>
  );
}
