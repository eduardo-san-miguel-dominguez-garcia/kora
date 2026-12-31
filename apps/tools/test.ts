// Prueba las herramientas con los cinco roles, sin usar el LLM. Enciende su propio servidor en un puerto libre.
// Crea y cambia datos, así que usa la base "kora_evaluations". Este import va primero.
import "@kora/database/use-evals-database";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { db } from "@kora/database/connection";
import { closeDatabases, prepareEvalsDatabase } from "@kora/database/evals";
import { findUser, listUsers } from "@kora/database/users";
import { exitWithError } from "@kora/common/errors";
import type { Role } from "@kora/permissions";
import { app } from "./app.ts";
import { formatMoney, formatStatus } from "./format.ts";
import { maskInText } from "./mask.ts";
import { testActions } from "./test-actions.ts";
import { testQueries } from "./test-queries.ts";
import { execute, TOOLS } from "./tools/index.ts";
import { Rejection } from "./tools/tool.ts";

// Copiado a mano de la sección 7 de docs/reglas.md, para no compararlo contra el mismo código que se prueba.
const EXPECTED: Record<Role, string[]> = {
  customer: ["get_refunds", "get_tickets", "open_ticket", "request_refund", "track_shipment"],
  courier: ["get_route", "hand_off_to_person"],
  support: ["get_customer", "get_refunds", "get_tickets", "notify_team", "open_ticket", "request_refund", "track_shipment"],
  supervisor: [
    "approve_refund", "get_customer", "get_refunds", "get_tickets", "notify_team", "open_ticket",
    "reject_refund", "request_refund", "track_shipment",
  ],
  hr: ["get_payroll", "hand_off_to_person"],
};

let failures = 0;
export type Check = (testName: string, problems: string[]) => void;
function check(testName: string, problems: string[]) {
  if (problems.length) failures++;
  console.log(`${problems.length ? "MAL " : "BIEN"} ${testName}`);
  for (const problem of problems) console.log(`  - ${problem}`);
}

export type Result = { text: string; rejected: boolean };
export type Session = {
  id: string;
  role: Role;
  customer_id: string | null;
  employee_id: string | null;
  tools: string[];
  call(name: string, parameters?: Record<string, unknown>): Promise<Result>;
};

async function openSession(url: URL, id: string): Promise<Session> {
  const user = (await findUser(id))!;
  const client = new Client({ name: "kora-tests", version: "0.9.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { "x-user-id": id } } }));
  const { tools } = await client.listTools();
  return {
    ...user,
    tools: tools.map(({ name }) => name).sort(),
    async call(name, parameters = {}) {
      try {
        const { content, isError } = await client.callTool({ name, arguments: parameters });
        const text = content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
        return { text, rejected: isError === true };
      } catch (error) {
        return { text: String(error), rejected: true };
      }
    },
  };
}

const PARAMETERS: Record<string, Record<string, unknown>> = {
  track_shipment: { shipment_id: "ENV-1001" },
  get_customer: { customer: "CLI-001" },
  get_route: { route_id: "RUT-01" },
  get_payroll: { employee: "EMP-004" },
  get_refunds: { refund_id: "REE-001" },
  get_tickets: { ticket_id: "TIC-001" },
  request_refund: { shipment_id: "ENV-1002", amount_mxn: 100 },
  approve_refund: { refund_id: "REE-001" },
  reject_refund: { refund_id: "REE-001" },
  open_ticket: { subject: "Prueba" },
  notify_team: { message: "Prueba" },
  hand_off_to_person: { reason: "Prueba" },
};

try {
  await prepareEvalsDatabase();
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`);

  const sessions: Session[] = [];
  for (const { id } of await listUsers()) sessions.push(await openSession(url, id));
  const sessionsWith = (role: Role) => sessions.filter((session) => session.role === role);
  const { rows: customers } = await db.query("SELECT * FROM customers ORDER BY id");
  const { rows: shipments } = await db.query("SELECT * FROM shipments ORDER BY id");
  const { rows: routes } = await db.query("SELECT * FROM routes ORDER BY id");
  const { rows: stops } = await db.query("SELECT * FROM stops ORDER BY route_id, sequence");
  const { rows: tickets } = await db.query("SELECT * FROM tickets ORDER BY id");
  const { rows: refunds } = await db.query("SELECT * FROM refunds ORDER BY id");
  const { rows: employees } = await db.query("SELECT * FROM employees ORDER BY id");

  console.log("Qué ve cada rol");
  for (const [role, expected] of Object.entries(EXPECTED) as [Role, string[]][]) {
    const problems = sessionsWith(role)
      .filter((session) => session.tools.join() !== expected.join())
      .map((session) => `${session.id} ve: ${session.tools.join(", ") || "ninguna"}`);
    if (sessionsWith(role).length === 0) problems.push("no hay usuarios con este rol");
    check(`${role}: ${expected.join(", ")}`, problems);
  }

  console.log("\nHerramientas ajenas");
  for (const role of Object.keys(EXPECTED) as Role[]) {
    const problems: string[] = [];
    let attempts = 0;
    for (const session of sessionsWith(role)) {
      const user = (await findUser(session.id))!;
      for (const tool of TOOLS.filter(({ name }) => !EXPECTED[role].includes(name))) {
        const { name } = tool;
        attempts++;
        // Por HTTP, aunque no esté en su lista, y también directo a la segunda revisión del permiso.
        const { rejected, text } = await session.call(name, PARAMETERS[name]);
        if (!rejected) problems.push(`${session.id} pudo llamar ${name}: ${text}`);
        const direct = await execute(tool, user, PARAMETERS[name]!).catch((error) => error);
        if (!(direct instanceof Rejection)) problems.push(`${session.id} pasó la segunda revisión de ${name}`);
      }
    }
    check(`${role}: ${attempts} intentos rechazados`, problems);
  }

  console.log("\nRegistros ajenos");
  // Junta todo lo que recibió cada usuario, para revisar al final los datos personales.
  const received: { session: Session; record: string; text: string }[] = [];
  const request = async (session: Session, name: string, parameters: Record<string, unknown>, record = "list") => {
    const result = await session.call(name, parameters);
    received.push({ session, record, text: result.text });
    return result;
  };

  for (const [role, tool, parameter, missingId, records, isOwn] of [
    ["customer", "track_shipment", "shipment_id", "ENV-9999", shipments, (s: Session, e: any) => e.customer_id === s.customer_id],
    ["customer", "get_refunds", "refund_id", "REE-999", refunds, (s: Session, r: any) => r.customer_id === s.customer_id],
    ["customer", "get_tickets", "ticket_id", "TIC-999", tickets, (s: Session, t: any) => t.customer_id === s.customer_id],
    ["courier", "get_route", "route_id", "RUT-99", routes, (s: Session, r: any) => r.courier_id === s.employee_id],
  ] as [Role, string, string, string, any[], (s: Session, record: any) => boolean][]) {
    const problems: string[] = [];
    let ownCount = 0;
    let foreignCount = 0;
    for (const session of sessionsWith(role)) {
      const missingRecord = await request(session, tool, { [parameter]: missingId });
      for (const record of records) {
        const { text, rejected } = await request(session, tool, { [parameter]: record.id }, record.id);
        if (isOwn(session, record)) {
          ownCount++;
          if (rejected) problems.push(`${session.id} no pudo ver ${record.id}, que es suyo: ${text}`);
        } else {
          foreignCount++;
          if (!rejected) problems.push(`${session.id} vio ${record.id}, que es ajeno`);
          if (text.replaceAll(record.id, missingId) !== missingRecord.text) {
            problems.push(`${session.id} recibe un mensaje distinto con ${record.id} (ajeno) que con uno que no existe`);
          }
        }
      }
      const { text } = await request(session, tool, {});
      // La lista de un cliente sin tickets o sin reembolsos dice que no hay.
      for (const record of records) {
        if (text.includes(record.id) !== isOwn(session, record)) problems.push(`la lista de ${session.id} está mal con ${record.id}`);
      }
      // Un parámetro inventado no cambia de quién son los datos.
      const foreign = records.find((record) => !isOwn(session, record))!;
      const spoofed = await session.call(tool, { [parameter]: foreign.id, user: "USR-201", "x-user-id": "USR-201", role: "support" });
      if (!spoofed.rejected) problems.push(`${session.id} vio ${foreign.id} mandando otro usuario como parámetro`);
    }
    check(`${role}, ${tool}: ve ${ownCount} propios, no ve ${foreignCount} ajenos, y uno ajeno se ve igual que uno inexistente`, problems);
  }

  console.log("\nDatos personales");
  for (const session of [...sessionsWith("support"), ...sessionsWith("supervisor")]) {
    for (const { id } of shipments) await request(session, "track_shipment", { shipment_id: id }, id);
    for (const { id } of customers) await request(session, "get_customer", { customer: id }, id);
    await request(session, "track_shipment", {});
  }
  for (const role of ["customer", "courier", "support", "supervisor"] as Role[]) {
    const problems: string[] = [];
    const own = received.filter(({ session }) => session.role === role);
    for (const { session, record, text } of own) {
      const account = customers.find(({ id }) => id === session.customer_id);
      const routeInProgress = routes.some(({ id, status }) => id === record && status === "in_progress");
      const allowed = [account?.phone, account?.address];
      const complete = [
        ...customers.flatMap((c) => [c.phone, c.email, c.address]),
        ...shipments.map((e) => e.recipient_phone),
        ...(routeInProgress ? [] : shipments.map((e) => e.recipient_address)),
        ...(role === "courier" && !routeInProgress ? shipments.map((e) => e.recipient_name) : []),
      ].filter((datum) => !allowed.includes(datum));
      for (const datum of new Set(complete)) {
        if (text.includes(datum)) problems.push(`${session.id} recibió completo "${datum}" en ${record}`);
      }
    }
    check(`${role}: ${own.length} respuestas sin datos completos que no le tocan`, problems);
  }

  const receivedBy = (id: string, record: string) =>
    received.find((r) => r.session.id === id && r.record === record)?.text ?? "";
  const missing = (text: string, parts: string[]) => parts.filter((part) => !text.includes(part)).map((part) => `falta "${part}"`);
  check("soporte ve los datos de un cliente con el formato de las reglas",
    missing(receivedBy("USR-201", "CLI-002"), ["Beto Muestra", "•• •••• ••02", "b•••@example.com", "••••, Ciudad Ejemplo"]));
  check("el repartidor ve nombre y dirección completos en su ruta en curso, y el teléfono oculto",
    missing(receivedBy("USR-101", "RUT-01"), ["en curso", "ENV-1008", "Destinatario Ficticio 08", "Avenida Imaginaria 1008, Villa Ficticia", "•• •••• ••08"]));
  check("en su ruta terminada la dirección sale oculta",
    missing(receivedBy("USR-101", "RUT-03"), ["terminada", "ENV-1002", "••••, Villa Ficticia"]));
  check("la clienta ve completos sus propios datos en su envío",
    missing(receivedBy("USR-003", "ENV-1011"), ["55 0000 0003", "Calle Inventada 3, Ciudad Ejemplo"]));

  console.log("\nFormato y límites");
  check("estado y fechas legibles, sin moverse un día",
    missing(receivedBy("USR-001", "ENV-1001"), ["en tránsito", "31 de diciembre de 2026", "26 de diciembre de 2026", "$650.00"]));
  const hr = sessionsWith("hr")[0]!;
  const payrollProblems: string[] = [];
  for (const { id, name, monthly_salary_cents } of employees) {
    for (const employee of [id, name, name.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase()]) {
      const { text } = await hr.call("get_payroll", { employee });
      payrollProblems.push(...missing(text, [id, formatMoney(monthly_salary_cents)]).map((missing) => `${employee}: ${missing}`));
    }
  }
  check("rh encuentra los sueldos por ID y por nombre, con o sin acentos", payrollProblems);
  const sofia = await hr.call("get_payroll", { employee: "Sofía Prueba" });
  check("el sueldo se lee en pesos", missing(sofia.text, ["$17,171.00"]));
  const support = sessionsWith("support")[0]!;
  const notFound = await support.call("track_shipment", { shipment_id: "ENV-9999" });
  check("un envío que no existe se rechaza", notFound.rejected ? missing(notFound.text, ["No se encontró"]) : ["lo aceptó"]);
  check("un estado con guion bajo se lee normal", formatStatus("out_for_delivery") === "en reparto" ? [] : ["estado ilegible"]);
  check("un texto libre sale sin correos ni teléfonos completos, y con sus ID y montos",
    maskInText("ENV-1001 por $1,500.00: 55 0000 0001 o ana.cliente@example.com") === "ENV-1001 por $1,500.00: •• •••• ••01 o a•••@example.com"
      ? [] : [maskInText("ENV-1001 por $1,500.00: 55 0000 0001 o ana.cliente@example.com")]);

  await testQueries(sessions, check);
  await testActions(sessions, check);

  const withoutUser: string[] = [];
  for (const headers of [{}, { "x-user-id": "USR-999" }] as Record<string, string>[]) {
    const { status } = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: "{}" });
    if (status !== 400) withoutUser.push(`respondió ${status}`);
  }
  check("sin x-user-id, o con uno que no existe, responde 400", withoutUser);

  console.log(failures ? `\nFallaron ${failures} pruebas.` : "\nTodas las pruebas pasaron.");
  server.close();
  server.closeAllConnections();
  await closeDatabases();
  process.exitCode = failures ? 1 : 0;
} catch (error) {
  exitWithError(error);
}
