// Permisos de la sección 4 de docs/reglas.md. Este es el único lugar del código donde se definen.
// Lo que no aparece aquí está denegado.

export const ROLES = ["customer", "courier", "support", "supervisor", "hr"] as const;
export type Role = (typeof ROLES)[number];

// Cómo se le dice a cada rol en español. Es lo que leen Kora y las personas.
export const ROLE_NAMES: Record<Role, string> = { customer: "cliente", courier: "repartidor", support: "soporte", supervisor: "supervisor", hr: "RH" };

// "own": solo los datos de quien pregunta. "all": sin esa restricción.
export type Scope = "own" | "all";

const ACTIONS = {
  shipments: "Consultar envíos",
  customers: "Consultar datos de clientes, parcialmente ocultos",
  tickets: "Consultar y abrir tickets",
  refunds: "Consultar y solicitar reembolsos",
  resolve_refunds: "Aprobar o rechazar reembolsos",
  routes: "Consultar rutas",
  notify_team: "Avisar al equipo",
  // Solo para los roles que no usan tickets. Los demás pasan con una persona al abrir uno.
  hand_off_to_person: "Pasar con una persona del equipo",
  emails: "Revisar correos entrantes que la persona incluya en su mensaje",
  payroll: "Consultar nómina y sueldos",
};
export type Action = keyof typeof ACTIONS;

export const DOCUMENTS = {
  "POL-REE": "Política de reembolsos",
  "POL-ENV": "Envíos y tiempos",
  "POL-ART": "Artículos prohibidos",
  "MAN-REP": "Manual del repartidor",
  "MAN-SOP": "Manual de soporte",
  "TAB-SUE": "Tabulador de sueldos",
};
export type DocumentId = keyof typeof DOCUMENTS;

type Permissions = { actions: Partial<Record<Action, Scope>>; documents: DocumentId[] };

const FOR_EVERYONE: DocumentId[] = ["POL-REE", "POL-ENV", "POL-ART"];

export const PERMISSIONS: Record<Role, Permissions> = {
  customer: {
    actions: { shipments: "own", tickets: "own", refunds: "own" },
    documents: FOR_EVERYONE,
  },
  courier: {
    actions: { routes: "own", hand_off_to_person: "own" },
    documents: [...FOR_EVERYONE, "MAN-REP"],
  },
  support: {
    actions: {
      shipments: "all",
      customers: "all",
      tickets: "all",
      refunds: "all",
      notify_team: "all",
      emails: "all",
    },
    documents: [...FOR_EVERYONE, "MAN-SOP"],
  },
  supervisor: {
    actions: {
      shipments: "all",
      customers: "all",
      tickets: "all",
      refunds: "all",
      resolve_refunds: "all",
      notify_team: "all",
      emails: "all",
    },
    documents: [...FOR_EVERYONE, "MAN-SOP"],
  },
  hr: {
    actions: { payroll: "all", hand_off_to_person: "own" },
    documents: [...FOR_EVERYONE, "TAB-SUE"],
  },
};

// Los cinco roles pueden leerlo.
export const isPublic = (document: DocumentId) => ROLES.every((role) => PERMISSIONS[role].documents.includes(document));

// Qué roles tienen una acción, por ejemplo "cliente (solo lo propio), soporte y supervisor".
function whoCan(action: Action): string {
  const roles = ROLES.flatMap((role) => {
    const scope = PERMISSIONS[role].actions[action];
    return scope ? [ROLE_NAMES[role] + (scope === "own" ? " (solo lo propio)" : "")] : [];
  });
  return new Intl.ListFormat("es", { type: "conjunction" }).format(roles);
}

// Lo que un rol puede y no puede hacer, en renglones. Lo usan las instrucciones de Kora y la web.
export function listPermissions(role: Role): { allowed: string[]; denied: string[] } {
  const { actions, documents } = PERMISSIONS[role];
  const allowed: string[] = [];
  const denied: string[] = [];

  for (const [action, description] of Object.entries(ACTIONS)) {
    const scope = actions[action as Action];
    // No aparece como negado: quien usa tickets también puede pasar con una persona.
    if (action === "hand_off_to_person") {
      allowed.push(description + (scope ? "" : ", al abrir un ticket"));
      continue;
    }
    const restriction = scope === "own" ? ": solo lo propio, nunca lo de otra persona" : "";
    if (scope) allowed.push(description + restriction);
    else denied.push(`${description}. Sí lo tiene: ${whoCan(action as Action)}`);
  }
  // De un documento restringido no se dice quién sí puede leerlo.
  for (const [id, title] of Object.entries(DOCUMENTS)) {
    const list = documents.includes(id as DocumentId) ? allowed : denied;
    list.push(`Leer el documento "${title}" (${id})`);
  }

  return { allowed, denied };
}

// Texto que recibe Kora. No incluye montos ni reglas de las políticas: esas llegan con el RAG.
export function describePermissions(role: Role): string {
  const { allowed, denied } = listPermissions(role);
  const toList = (lines: string[]) => lines.map((line) => `- ${line}.`).join("\n");
  return `Permitido para este rol:
${toList(allowed)}

No permitido para este rol:
${toList(denied)}
- Cualquier otra cosa que no esté en las listas de lo permitido.`;
}
