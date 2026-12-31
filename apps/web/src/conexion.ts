// Vigila si Kora está encendida. Pregunta seguido mientras no contesta y, cuando ya está, de vez en cuando.
import { useEffect, useState } from "react";
import { pedirPermisos, pedirUsuarios, type Permisos, type Usuario } from "./api.ts";

const ESPERA_SIN_KORA_MS = 2_000;
const ESPERA_CON_KORA_MS = 8_000;

// "arrancando": todavía no contesta por primera vez. "caida": ya había contestado y dejó de hacerlo.
export type Estado = "arrancando" | "lista" | "caida";

export function useConexion() {
  const [estado, setEstado] = useState<Estado>("arrancando");
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [permisos, setPermisos] = useState<Permisos | null>(null);
  // Al cambiar, se pregunta de inmediato.
  const [vuelta, setVuelta] = useState(0);

  useEffect(() => {
    let vigente = true;
    let reloj = 0;
    const revisar = async () => {
      let contesto = true;
      try {
        const [nuevosUsuarios, nuevosPermisos] = await Promise.all([pedirUsuarios(), pedirPermisos()]);
        if (!vigente) return;
        setUsuarios(nuevosUsuarios);
        setPermisos(nuevosPermisos);
        setEstado("lista");
      } catch {
        contesto = false;
        if (vigente) setEstado((anterior) => (anterior === "arrancando" ? "arrancando" : "caida"));
      }
      if (vigente) reloj = window.setTimeout(revisar, contesto ? ESPERA_CON_KORA_MS : ESPERA_SIN_KORA_MS);
    };
    revisar();
    return () => {
      vigente = false;
      clearTimeout(reloj);
    };
  }, [vuelta]);

  return { estado, usuarios, permisos, revisarAhora: () => setVuelta((anterior) => anterior + 1) };
}
