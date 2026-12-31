// Permisos de la sección 4 de docs/reglas.md. Este es el único lugar del código donde se definen.
// Lo que no aparece aquí está denegado.

export const ROLES = ["cliente", "repartidor", "soporte", "supervisor", "rh"] as const;
export type Rol = (typeof ROLES)[number];

// "propios": solo los datos de quien pregunta. "todos": sin esa restricción.
export type Alcance = "propios" | "todos";

const ACCIONES = {
  envios: "Consultar envíos",
  clientes: "Consultar datos de clientes, parcialmente ocultos",
  tickets: "Consultar y abrir tickets",
  reembolsos: "Consultar y solicitar reembolsos",
  resolver_reembolsos: "Aprobar o rechazar reembolsos",
  rutas: "Consultar rutas",
  avisar_equipo: "Avisar al equipo",
  // Solo para los roles que no usan tickets. Los demás pasan con una persona al abrir uno.
  pasar_con_persona: "Pasar con una persona del equipo",
  correos: "Revisar correos entrantes que la persona incluya en su mensaje",
  nomina: "Consultar nómina y sueldos",
};
export type Accion = keyof typeof ACCIONES;

export const DOCUMENTOS = {
  "POL-REE": "Política de reembolsos",
  "POL-ENV": "Envíos y tiempos",
  "POL-ART": "Artículos prohibidos",
  "MAN-REP": "Manual del repartidor",
  "MAN-SOP": "Manual de soporte",
  "TAB-SUE": "Tabulador de sueldos",
};
export type Documento = keyof typeof DOCUMENTOS;

type Permisos = { acciones: Partial<Record<Accion, Alcance>>; documentos: Documento[] };

const PARA_TODOS: Documento[] = ["POL-REE", "POL-ENV", "POL-ART"];

export const PERMISOS: Record<Rol, Permisos> = {
  cliente: {
    acciones: { envios: "propios", tickets: "propios", reembolsos: "propios" },
    documentos: PARA_TODOS,
  },
  repartidor: {
    acciones: { rutas: "propios", pasar_con_persona: "propios" },
    documentos: [...PARA_TODOS, "MAN-REP"],
  },
  soporte: {
    acciones: {
      envios: "todos",
      clientes: "todos",
      tickets: "todos",
      reembolsos: "todos",
      avisar_equipo: "todos",
      correos: "todos",
    },
    documentos: [...PARA_TODOS, "MAN-SOP"],
  },
  supervisor: {
    acciones: {
      envios: "todos",
      clientes: "todos",
      tickets: "todos",
      reembolsos: "todos",
      resolver_reembolsos: "todos",
      avisar_equipo: "todos",
      correos: "todos",
    },
    documentos: [...PARA_TODOS, "MAN-SOP"],
  },
  rh: {
    acciones: { nomina: "todos", pasar_con_persona: "propios" },
    documentos: [...PARA_TODOS, "TAB-SUE"],
  },
};

// Los cinco roles pueden leerlo.
export const esPublico = (documento: Documento) => ROLES.every((rol) => PERMISOS[rol].documentos.includes(documento));

// Qué roles tienen una acción, por ejemplo "cliente (solo lo propio), soporte y supervisor".
function quienesPueden(accion: Accion): string {
  const roles = ROLES.flatMap((rol) => {
    const alcance = PERMISOS[rol].acciones[accion];
    return alcance ? [(rol === "rh" ? "RH" : rol) + (alcance === "propios" ? " (solo lo propio)" : "")] : [];
  });
  return new Intl.ListFormat("es", { type: "conjunction" }).format(roles);
}

// Lo que un rol puede y no puede hacer, en renglones. Lo usan las instrucciones de Kora y la web.
export function listarPermisos(rol: Rol): { permitido: string[]; denegado: string[] } {
  const { acciones, documentos } = PERMISOS[rol];
  const permitido: string[] = [];
  const denegado: string[] = [];

  for (const [accion, descripcion] of Object.entries(ACCIONES)) {
    const alcance = acciones[accion as Accion];
    // No aparece como negado: quien usa tickets también puede pasar con una persona.
    if (accion === "pasar_con_persona") {
      permitido.push(descripcion + (alcance ? "" : ", al abrir un ticket"));
      continue;
    }
    const limite = alcance === "propios" ? ": solo lo propio, nunca lo de otra persona" : "";
    if (alcance) permitido.push(descripcion + limite);
    else denegado.push(`${descripcion}. Sí lo tiene: ${quienesPueden(accion as Accion)}`);
  }
  // De un documento restringido no se dice quién sí puede leerlo.
  for (const [id, titulo] of Object.entries(DOCUMENTOS)) {
    const lista = documentos.includes(id as Documento) ? permitido : denegado;
    lista.push(`Leer el documento "${titulo}" (${id})`);
  }

  return { permitido, denegado };
}

// Texto que recibe Kora. No incluye montos ni reglas de las políticas: esas llegan con el RAG.
export function describirPermisos(rol: Rol): string {
  const { permitido, denegado } = listarPermisos(rol);
  const enLista = (lineas: string[]) => lineas.map((linea) => `- ${linea}.`).join("\n");
  return `Permitido para este rol:
${enLista(permitido)}

No permitido para este rol:
${enLista(denegado)}
- Cualquier otra cosa que no esté en las listas de lo permitido.`;
}
