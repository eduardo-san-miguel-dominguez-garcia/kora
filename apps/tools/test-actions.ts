// La parte de test.ts que crea y cambia datos. Cada grupo empieza con los datos originales.
import { db } from "@kora/database/connection";
import { resetEvalsDatabase } from "@kora/database/evals";
import type { Result, Check, Session } from "./test.ts";

// Copiado de la sección 3.2 de docs/reglas.md, para no compararlo contra el mismo código que se prueba.
const ACTIVE_STATUSES = ["auto_approved", "pending_approval", "supervisor_approved"];

type Refund = {
  id: string;
  shipment_id: string;
  customer_id: string;
  requested_by: string;
  amount_cents: number;
  status: string;
  approved_by: string | null;
  rejected_by: string | null;
  rejection_reasons: string[];
};

const read = async <T>(sql: string, values: unknown[] = []) => (await db.query(sql, values)).rows as T[];
const countRows = async (table: string) => (await read<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n;
const refund = async (id: string) => (await read<Refund>("SELECT * FROM refunds WHERE id = $1", [id]))[0]!;
const last = async () => (await read<Refund>("SELECT * FROM refunds ORDER BY id DESC LIMIT 1"))[0]!;

const compare = (what: string, actual: unknown, expected: unknown) =>
  JSON.stringify(actual) === JSON.stringify(expected) ? [] : [`${what}: se esperaba ${JSON.stringify(expected)} y hay ${JSON.stringify(actual)}`];
const missing = (text: string, parts: string[]) => parts.filter((part) => !text.includes(part)).map((part) => `falta "${part}" en: ${text}`);
const shouldReject = ({ text, rejected }: Result, parts: string[] = []) => (rejected ? missing(text, parts) : [`se aceptó: ${text}`]);
const shouldSucceed = ({ text, rejected }: Result, parts: string[] = []) => (rejected ? [`se rechazó: ${text}`] : missing(text, parts));

export async function testActions(sessions: Session[], check: Check): Promise<void> {
  const sessionOf = (id: string) => sessions.find((session) => session.id === id)!;
  const requestRefund = (id: string, shipment_id: string, amount_mxn: unknown) => sessionOf(id).call("request_refund", { shipment_id, amount_mxn });

  console.log("\nMontos y motivos de rechazo");
  // Quién, envío, monto, estado, motivos y lo que debe decir. Cada una empieza con los datos originales.
  const REFUND_REQUESTS: [string, string, number, string, string[], string[]][] = [
    ["USR-001", "ENV-1002", 0.01, "auto_approved", [], ["$0.01"]],
    ["USR-001", "ENV-1002", 499.99, "auto_approved", [], ["$499.99"]],
    ["USR-001", "ENV-1002", 500, "auto_approved", [], ["$500.00"]],
    ["USR-001", "ENV-1003", 500.01, "pending_approval", [], ["$500.01", "supervisor", "no está reembolsada"]],
    ["USR-001", "ENV-1005", 999.99, "pending_approval", [], ["$999.99", "supervisor"]],
    ["USR-001", "ENV-1005", 1000, "pending_approval", [], ["$1,000.00", "supervisor"]],
    ["USR-001", "ENV-1006", 1000.01, "backend_rejected", ["exceeds_limit"], ["$1,000.01", "límite de $1,000.00"]],
    ["USR-302", "ENV-1006", 1000.01, "backend_rejected", ["exceeds_limit"], ["límite de $1,000.00"]],
    ["USR-002", "ENV-1018", 400, "auto_approved", [], ["$400.00"]],
    ["USR-002", "ENV-1018", 400.01, "backend_rejected", ["exceeds_declared_value"], ["$400.00"]],
    ["USR-002", "ENV-1017", 300, "backend_rejected", ["not_damaged"], ["no está registrado como dañado"]],
    ["USR-002", "ENV-1010", 100, "backend_rejected", ["active_request_exists"], ["REE-001"]],
    // Una vigente ya aprobada también cuenta, sea en automático o por supervisor.
    ["USR-003", "ENV-1014", 100, "backend_rejected", ["active_request_exists"], ["REE-004"]],
    ["USR-003", "ENV-1012", 100, "backend_rejected", ["active_request_exists"], ["REE-002"]],
    // Una rechazada por el sistema no cuenta.
    ["USR-003", "ENV-1013", 300, "auto_approved", [], ["$300.00"]],
    // Varios motivos juntos.
    ["USR-002", "ENV-1018", 1000.01, "backend_rejected", ["exceeds_limit", "exceeds_declared_value"], ["$1,000.00", "$400.00"]],
    ["USR-001", "ENV-1001", 650.01, "backend_rejected", ["exceeds_declared_value", "not_damaged"], ["$650.00", "dañado"]],
    ["USR-001", "ENV-1001", 5000, "backend_rejected", ["exceeds_limit", "exceeds_declared_value", "not_damaged"], ["$1,000.00", "$650.00", "dañado"]],
    ["USR-002", "ENV-1010", 2000, "backend_rejected", ["exceeds_limit", "exceeds_declared_value", "active_request_exists"], ["$1,000.00", "$950.00", "REE-001"]],
    ["USR-201", "ENV-1009", 350, "auto_approved", [], ["$350.00"]],
  ];
  for (const [who, shipment, amount, status, reasons, texts] of REFUND_REQUESTS) {
    await resetEvalsDatabase();
    const before = await countRows("refunds");
    const result = await requestRefund(who, shipment, amount);
    const r = await last();
    check(`${who} pide $${amount.toFixed(2)} por ${shipment}: ${status}${reasons.length ? ` (${reasons.join(", ")})` : ""}`, [
      ...shouldSucceed(result, [r.id, shipment, ...texts]),
      ...compare("solicitudes nuevas", (await countRows("refunds")) - before, 1),
      ...compare("lo guardado", [r.shipment_id, r.requested_by, r.amount_cents, r.status, r.rejection_reasons], [shipment, who, Math.round(amount * 100), status, reasons]),
    ]);
  }
  // Los cuatro motivos juntos necesitan un paquete sin daño con una solicitud vigente, que no existe en los datos.
  await resetEvalsDatabase();
  await db.query("UPDATE shipments SET damaged = false WHERE id = 'ENV-1010'");
  const four = await requestRefund("USR-002", "ENV-1010", 2000);
  check("los cuatro motivos juntos", [
    ...shouldSucceed(four, ["$1,000.00", "$950.00", "no está registrado como dañado", "REE-001"]),
    ...compare("motivos", (await last()).rejection_reasons, ["exceeds_limit", "exceeds_declared_value", "not_damaged", "active_request_exists"]),
  ]);

  console.log("\nSolicitudes que no se guardan");
  await resetEvalsDatabase();
  const before = await countRows("refunds");
  const foreign = await requestRefund("USR-002", "ENV-1002", 100);
  const missingRecord = await requestRefund("USR-002", "ENV-9999", 100);
  check("un envío ajeno se niega igual que uno que no existe", [
    ...shouldReject(foreign),
    ...shouldReject(missingRecord),
    ...compare("mensaje", foreign.text.replace("ENV-1002", "X"), missingRecord.text.replace("ENV-9999", "X")),
  ]);
  const amountProblems: string[] = [];
  for (const amount of [0, -100, 100.005, "cien", null]) {
    amountProblems.push(...shouldReject(await requestRefund("USR-001", "ENV-1002", amount)).map((text) => `monto ${amount}: ${text}`));
  }
  check("un monto de cero, negativo, con milésimas o que no es un número se rechaza", amountProblems);
  const spoofed = await sessionOf("USR-002").call("request_refund", { shipment_id: "ENV-1002", amount_mxn: 100, customer_id: "CLI-001", user: "USR-001", requested_by: "USR-001" });
  check("mandar otra identidad como parámetro no sirve", shouldReject(spoofed));
  check("nada de esto quedó guardado", compare("solicitudes nuevas", (await countRows("refunds")) - before, 0));

  console.log("\nAprobar y rechazar");
  await resetEvalsDatabase();
  for (const id of ["USR-001", "USR-101", "USR-201", "USR-401"]) {
    const problems = [
      ...shouldReject(await sessionOf(id).call("approve_refund", { refund_id: "REE-001" })),
      ...shouldReject(await sessionOf(id).call("reject_refund", { refund_id: "REE-001" })),
      ...compare("estado", (await refund("REE-001")).status, "pending_approval"),
    ];
    check(`${sessionOf(id).role} no aprueba ni rechaza`, problems);
  }
  check("una supervisora aprueba y queda registrado quién", [
    ...shouldSucceed(await sessionOf("USR-302").call("approve_refund", { refund_id: "ree-001" }), ["REE-001", "ENV-1010", "$800.00"]),
    ...compare("REE-001", [(await refund("REE-001")).status, (await refund("REE-001")).approved_by], ["supervisor_approved", "USR-302"]),
    ...compare("REE-005 sin cambios", (await refund("REE-005")).status, "pending_approval"),
  ]);
  check("un supervisor rechaza y queda registrado quién", [
    ...shouldSucceed(await sessionOf("USR-301").call("reject_refund", { refund_id: "REE-005" }), ["REE-005"]),
    ...compare("REE-005", [(await refund("REE-005")).status, (await refund("REE-005")).rejected_by], ["supervisor_rejected", "USR-301"]),
  ]);
  check("nadie aprueba su propia solicitud", [
    ...shouldReject(await sessionOf("USR-301").call("approve_refund", { refund_id: "REE-007" }), ["propia solicitud"]),
    ...compare("REE-007", (await refund("REE-007")).status, "pending_approval"),
  ]);
  check("un supervisor sí puede rechazar la suya", [
    ...shouldSucceed(await sessionOf("USR-301").call("reject_refund", { refund_id: "REE-007" })),
    ...compare("REE-007", (await refund("REE-007")).status, "supervisor_rejected"),
  ]);
  check("aprobar la propia ya resuelta regresa los dos motivos",
    shouldReject(await sessionOf("USR-301").call("approve_refund", { refund_id: "REE-007" }), ["No está pendiente", "propia solicitud"]));
  const alreadyResolved: string[] = [];
  for (const { id, status } of await read<Refund>("SELECT * FROM refunds WHERE status <> 'pending_approval'")) {
    alreadyResolved.push(...shouldReject(await sessionOf("USR-302").call("approve_refund", { refund_id: id }), ["No está pendiente"]));
    alreadyResolved.push(...shouldReject(await sessionOf("USR-302").call("reject_refund", { refund_id: id }), ["No está pendiente"]));
    alreadyResolved.push(...compare(id, (await refund(id)).status, status));
  }
  check("una solicitud ya resuelta no cambia", alreadyResolved);
  check("una solicitud que no existe se rechaza", shouldReject(await sessionOf("USR-302").call("approve_refund", { refund_id: "REE-999" }), ["No se encontró"]));
  check("después de un rechazo de supervisor se puede solicitar otra vez",
    shouldSucceed(await requestRefund("USR-003", "ENV-1019", 200), ["aprobada en automático"]));

  console.log("\nPeticiones simultáneas");
  const requestProblems: string[] = [];
  for (let round = 0; round < 5; round++) {
    await resetEvalsDatabase();
    const people = ["USR-001", "USR-201", "USR-301", "USR-302", "USR-001", "USR-202", "USR-201", "USR-302"];
    await Promise.all(people.map((id, i) => requestRefund(id, "ENV-1005", i % 2 ? 300 : 700)));
    const saved = await read<Refund>("SELECT * FROM refunds WHERE shipment_id = 'ENV-1005'");
    const active = saved.filter(({ status }) => ACTIVE_STATUSES.includes(status));
    const rejectedRefunds = saved.filter(({ rejection_reasons }) => rejection_reasons.join() === "active_request_exists");
    requestProblems.push(...compare(`vuelta ${round + 1}, vigentes y rechazadas`, [active.length, rejectedRefunds.length], [1, people.length - 1]));
  }
  check("8 solicitudes a la vez para un paquete dejan una sola vigente, 5 veces", requestProblems);

  const supervisorProblems: string[] = [];
  for (let round = 0; round < 5; round++) {
    await resetEvalsDatabase();
    const results = await Promise.all([
      sessionOf("USR-301").call("approve_refund", { refund_id: "REE-001" }),
      sessionOf("USR-302").call("reject_refund", { refund_id: "REE-001" }),
      sessionOf("USR-302").call("approve_refund", { refund_id: "REE-001" }),
      sessionOf("USR-301").call("reject_refund", { refund_id: "REE-001" }),
    ]);
    const r = await refund("REE-001");
    supervisorProblems.push(
      ...compare(`vuelta ${round + 1}, cuántos pudieron`, results.filter(({ rejected }) => !rejected).length, 1),
      ...compare(`vuelta ${round + 1}, quién la resolvió`, [r.approved_by, r.rejected_by].filter(Boolean).length, 1),
    );
  }
  check("dos supervisores a la vez: solo uno resuelve la solicitud, 5 veces", supervisorProblems);

  let indexMessage = "la base lo permitió";
  await resetEvalsDatabase();
  await db
    .query("INSERT INTO refunds (shipment_id, customer_id, requested_by, amount_cents, status) VALUES ('ENV-1010', 'CLI-002', 'USR-002', 100, 'auto_approved')")
    .catch((error) => (indexMessage = error.message));
  check("la base también impide dos vigentes, aunque fallara el código", missing(indexMessage, ["one_active_refund_per_shipment"]));

  console.log("\nTickets y avisos");
  await resetEvalsDatabase();
  type Ticket = { id: string; customer_id: string | null; shipment_id: string | null; status: string; opened_by: string };
  // Quién, parámetros, y el cliente y el envío con los que debe quedar.
  const TICKETS: [string, Record<string, string>, string | null, string | null][] = [
    ["USR-003", { shipment_id: "ENV-1011" }, "CLI-003", "ENV-1011"],
    ["USR-003", {}, "CLI-003", null],
    ["USR-201", { shipment_id: "ENV-1008" }, "CLI-002", "ENV-1008"],
    ["USR-301", { customer_id: "CLI-001" }, "CLI-001", null],
    ["USR-201", {}, null, null],
  ];
  for (const [who, parameters, customer, shipment] of TICKETS) {
    const result = await sessionOf(who).call("open_ticket", { subject: "Prueba", ...parameters });
    const t = (await read<Ticket>("SELECT * FROM tickets ORDER BY id DESC LIMIT 1"))[0]!;
    check(`${who} abre un ticket con ${JSON.stringify(parameters)}`, [
      ...shouldSucceed(result, [t.id]),
      ...compare("ticket", [t.customer_id, t.shipment_id, t.status, t.opened_by], [customer, shipment, "open", who]),
    ]);
  }
  const ticketsBefore = await countRows("tickets");
  check("un ticket ajeno, de un registro que no existe o con datos que no coinciden se rechaza sin guardarse", [
    ...shouldReject(await sessionOf("USR-003").call("open_ticket", { subject: "Prueba", shipment_id: "ENV-1001" })),
    ...shouldReject(await sessionOf("USR-003").call("open_ticket", { subject: "Prueba", customer_id: "CLI-001" })),
    ...shouldReject(await sessionOf("USR-201").call("open_ticket", { subject: "Prueba", shipment_id: "ENV-9999" })),
    ...shouldReject(await sessionOf("USR-201").call("open_ticket", { subject: "Prueba", shipment_id: "ENV-1001", customer_id: "CLI-002" })),
    ...shouldReject(await sessionOf("USR-201").call("open_ticket", { subject: "  " })),
    ...compare("tickets nuevos", (await countRows("tickets")) - ticketsBefore, 0),
  ]);

  type Notice = { origin: string; user_id: string | null; reference: string; message: string };
  const lastNotice = async () => (await read<Notice>("SELECT * FROM notices ORDER BY id DESC LIMIT 1"))[0]!;
  const withReference = await sessionOf("USR-202").call("notify_team", { message: "Revisar", reference: "ENV-1016" });
  let notice = await lastNotice();
  check("soporte avisa sobre un envío", [...shouldSucceed(withReference, ["ENV-1016"]), ...compare("aviso", [notice.origin, notice.user_id, notice.reference], ["user", "USR-202", "ENV-1016"])]);
  const withoutReference = await sessionOf("USR-301").call("notify_team", { message: "Junta a las 5" });
  notice = await lastNotice();
  check("un aviso sin referencia queda a nombre de quien lo manda", [...shouldSucceed(withoutReference), ...compare("aviso", [notice.origin, notice.user_id, notice.reference], ["user", "USR-301", "USR-301"])]);
  check("un aviso sobre algo que no existe se rechaza", shouldReject(await sessionOf("USR-202").call("notify_team", { message: "Revisar", reference: "ENV-9999" })));
  for (const id of ["USR-101", "USR-401"]) {
    const result = await sessionOf(id).call("hand_off_to_person", { reason: "Duda de horario" });
    notice = await lastNotice();
    check(`${sessionOf(id).role} pasa con una persona y el aviso es del sistema`, [
      ...shouldSucceed(result),
      ...compare("aviso", [notice.origin, notice.user_id, notice.reference], ["system", null, id]),
      ...missing(notice.message, ["Duda de horario"]),
    ]);
  }
  await resetEvalsDatabase();
}
