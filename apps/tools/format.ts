// Convierte los datos en texto legible para Kora.

export const MAX_ROWS = 20;

// Cómo se le dice en español a cada estado que se guarda en la base.
const STATUS_NAMES: Record<string, string> = {
  registered: "registrado",
  in_transit: "en tránsito",
  out_for_delivery: "en reparto",
  delivered: "entregado",
  scheduled: "programada",
  in_progress: "en curso",
  completed: "terminada",
  open: "abierto",
  closed: "cerrado",
  auto_approved: "aprobado automático",
  pending_approval: "pendiente de aprobación",
  supervisor_approved: "aprobado supervisor",
  supervisor_rejected: "rechazado supervisor",
  backend_rejected: "rechazado backend",
};
export const formatStatus = (status: string) => STATUS_NAMES[status] ?? status;

// 1717100 -> "$17,171.00"
export const formatMoney = (cents: number) =>
  `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Lo que agrega una consulta para saber cuántas filas hay en total, aunque LIMIT entregue menos.
export const COUNT = "count(*) OVER ()::int AS total";

// Kora recibe solo el texto. El total y los renglones van aparte, para la plantilla de una consulta directa.
export type ListResult = { text: string; total: number; lines: string[] };

export const emptyList = (text: string): ListResult => ({ text, total: 0, lines: [] });

// Empieza con el total real, para que Kora no tenga que contar. "subject" dice qué se cuenta: "tickets del cliente CLI-000".
export function list<T extends { total: number }>(subject: string, rows: T[], toText: (row: T) => string, separator = "\n"): ListResult {
  const total = rows[0]?.total ?? 0;
  const lines = rows.slice(0, MAX_ROWS).map(toText);
  const truncation = total > lines.length ? `. Solo se muestran los primeros ${lines.length}` : "";
  return { text: [`Total de ${subject}: ${total}${truncation}.`, ...lines].join(separator), total, lines };
}
