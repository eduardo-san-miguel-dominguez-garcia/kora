// La parte de test.ts que revisa los filtros, los ID de otro tipo y los totales de las listas.
import { db } from "@kora/database/connection";
import { resetEvalsDatabase } from "@kora/database/evals";
import { MAX_ROWS } from "./format.ts";
import type { Result, Check, Session } from "./test.ts";

type RecordRow = { id: string; customer_id: string; status: string };

// Las listas que se pueden filtrar por cliente. "title" es como las nombra su total.
const LISTS = [
  { tool: "track_shipment", table: "shipments", title: "envíos", prefix: "ENV" },
  { tool: "get_tickets", table: "tickets", title: "tickets", prefix: "TIC" },
  { tool: "get_refunds", table: "refunds", title: "solicitudes de reembolso", prefix: "REE" },
];

const read = async (table: string) => (await db.query<RecordRow>(`SELECT id, customer_id, status FROM ${table} ORDER BY id`)).rows;

export async function testQueries(sessions: Session[], check: Check): Promise<void> {
  const sessionsWith = (...roles: string[]) => sessions.filter(({ role }) => roles.includes(role));

  // La lista empieza con el total y trae un renglón por cada registro esperado, y ninguno más.
  const shouldList = ({ text, rejected }: Result, { title, prefix }: (typeof LISTS)[number], expected: RecordRow[], who: string): string[] => {
    if (rejected) return [`${who}: se rechazó: ${text}`];
    const [first, ...lines] = text.split("\n");
    const ids = lines.map((line) => new RegExp(`^${prefix}-\\d+`).exec(line)?.[0]).sort();
    return [
      ...(first!.startsWith(`Total de ${title}`) && first!.endsWith(`: ${expected.length}.`) ? [] : [`${who}: el total es "${first}" y son ${expected.length}`]),
      ...(ids.join() === expected.map(({ id }) => id).sort().join() ? [] : [`${who}: listó ${ids.join(", ")}`]),
    ];
  };
  const shouldExplain = ({ text, rejected }: Result, parts: string[], who: string): string[] => [
    ...(rejected ? [] : [`${who}: se aceptó: ${text}`]),
    ...parts.filter((part) => !text.includes(part)).map((part) => `${who}: falta "${part}" en: ${text}`),
    ...(/no existe|No se encontró/.test(text) ? [`${who}: dice que no existe: ${text}`] : []),
  ];

  console.log("\nBuscar por cliente");
  await resetEvalsDatabase();
  await db.query("INSERT INTO customers (id, name, email, phone, address) VALUES ('CLI-004', 'Cliente Sin Registros', 'x@example.com', '55 0000 0004', 'Calle 4, Ciudad Ejemplo')");
  for (const list of LISTS) {
    const { tool, table, title } = list;
    const records = await read(table);
    const ofCustomer = (id: string | null) => records.filter(({ customer_id }) => customer_id === id);
    const problems: string[] = [];
    for (const session of sessionsWith("support", "supervisor")) {
      problems.push(...shouldList(await session.call(tool), list, records, `${session.id} sin filtro`));
      for (const customer_id of ["CLI-001", "CLI-002", "CLI-003"]) {
        const who = `${session.id} con ${customer_id}`;
        const result = await session.call(tool, { customer_id: customer_id.toLowerCase() });
        // En los datos originales, CLI-001 no tiene reembolsos.
        if (ofCustomer(customer_id).length) problems.push(...shouldList(result, list, ofCustomer(customer_id), who));
        else if (result.rejected || result.text !== `El cliente ${customer_id} sí existe, pero no tiene ${title}.`) problems.push(`${who}: ${result.text}`);
      }
      const empty = await session.call(tool, { customer_id: "CLI-004" });
      if (empty.rejected || empty.text !== `El cliente CLI-004 sí existe, pero no tiene ${title}.`) problems.push(`${session.id} con un cliente sin registros: ${empty.text}`);
      const missingRecord = await session.call(tool, { customer_id: "CLI-999" });
      if (!missingRecord.rejected || missingRecord.text !== "No se encontró al cliente CLI-999.") problems.push(`${session.id} con uno que no existe: ${missingRecord.text}`);
    }
    check(`soporte y supervisor, ${tool}: solo lo de ese cliente, y distingue al que no tiene nada del que no existe`, problems);

    const customerProblems: string[] = [];
    for (const session of sessionsWith("customer")) {
      const ownItems = ofCustomer(session.customer_id);
      const own = await session.call(tool, { customer_id: session.customer_id });
      if (ownItems.length) customerProblems.push(...shouldList(own, list, ownItems, `${session.id} con su cliente`));
      else if (own.rejected || !own.text.includes(`no tiene ${title}`)) customerProblems.push(`${session.id} con su cliente: ${own.text}`);
      const missingRecord = await session.call(tool, { customer_id: "CLI-999" });
      for (const foreign of ["CLI-001", "CLI-002", "CLI-003", "CLI-004"].filter((id) => id !== session.customer_id)) {
        const { text, rejected } = await session.call(tool, { customer_id: foreign });
        if (!rejected || text.replace(foreign, "CLI-999") !== missingRecord.text) customerProblems.push(`${session.id} con ${foreign}: ${text}`);
      }
    }
    check(`cliente, ${tool}: ve lo suyo, y uno ajeno se ve igual que uno inexistente`, customerProblems);

    const withoutPermission: string[] = [];
    for (const session of sessionsWith("courier", "hr")) {
      const { text, rejected } = await session.call(tool, { customer_id: "CLI-002" });
      if (!rejected || text.includes("CLI-002")) withoutPermission.push(`${session.id}: ${text}`);
    }
    check(`repartidor y rh, ${tool}: siguen sin poder usarla`, withoutPermission);
  }

  console.log("\nFiltrar por estado");
  for (const list of LISTS.filter(({ table }) => table !== "shipments")) {
    const records = await read(list.table);
    const problems: string[] = [];
    for (const session of sessionsWith("customer", "support", "supervisor")) {
      const visible = records.filter(({ customer_id }) => session.role !== "customer" || customer_id === session.customer_id);
      for (const status of new Set(records.map((record) => record.status))) {
        const expected = visible.filter((record) => record.status === status);
        const result = await session.call(list.tool, { status });
        if (expected.length) problems.push(...shouldList(result, list, expected, `${session.id}, ${status}`));
        else if (result.rejected || !result.text.startsWith(`No hay ${list.title} con estado`)) problems.push(`${session.id}, ${status}: ${result.text}`);
      }
      if (!(await session.call(list.tool, { status: "inventado" })).rejected) problems.push(`${session.id}: aceptó un estado inventado`);
    }
    check(`${list.tool}: cada estado, con los permisos de cliente, soporte y supervisor`, problems);
  }

  const shipments = LISTS[0]!;
  const undeliveredProblems: string[] = [];
  for (const session of sessionsWith("customer", "support", "supervisor")) {
    const visible = (await read("shipments")).filter(({ customer_id }) => session.role !== "customer" || customer_id === session.customer_id);
    const undelivered = visible.filter(({ status }) => status !== "delivered");
    undeliveredProblems.push(...shouldList(await session.call("track_shipment", { undelivered: true }), shipments, undelivered, `${session.id} sin entregar`));
    undeliveredProblems.push(...shouldList(await session.call("track_shipment", { undelivered: false }), shipments, visible, `${session.id} con false`));
  }
  const foreign = await sessionsWith("customer")[0]!.call("track_shipment", { undelivered: true, customer_id: "CLI-002" });
  if (!foreign.rejected) undeliveredProblems.push(`un cliente vio los envíos de otro: ${foreign.text}`);
  const empty = await sessionsWith("support")[0]!.call("track_shipment", { undelivered: true, customer_id: "CLI-004" });
  if (empty.text !== "El cliente CLI-004 sí existe, pero no tiene envíos sin entregar.") undeliveredProblems.push(empty.text);
  check("track_shipment: solo los que no se han entregado, sin cambiar los permisos", undeliveredProblems);

  console.log("\nID de otro tipo");
  // Quién, herramienta, parámetros y lo que debe decir el rechazo.
  const WRONG_IDS: [string, string, Record<string, unknown>, string[]][] = [
    ["USR-201", "track_shipment", { shipment_id: "CLI-002" }, ["CLI-002 es el ID de un cliente, no de un envío", 'customer_id="CLI-002"']],
    ["USR-201", "get_tickets", { shipment_id: "cli-002" }, ["CLI-002 es el ID de un cliente, no de un envío", 'customer_id="CLI-002"']],
    ["USR-201", "get_refunds", { shipment_id: "CLI-002" }, ["CLI-002 es el ID de un cliente, no de un envío", 'customer_id="CLI-002"']],
    ["USR-002", "track_shipment", { shipment_id: "CLI-002" }, ['customer_id="CLI-002"']],
    ["USR-002", "get_tickets", { ticket_id: "ENV-1010" }, ["un envío, no de un ticket", 'shipment_id="ENV-1010"']],
    ["USR-301", "get_refunds", { refund_id: "TIC-001" }, ["un ticket, no de una solicitud de reembolso", "parámetro ticket_id", "REE-000"]],
    ["USR-301", "get_refunds", { customer_id: "ENV-1010" }, ['shipment_id="ENV-1010"']],
    ["USR-201", "track_shipment", { shipment_id: "1010" }, ["no tiene el formato", "ENV-0000"]],
    ["USR-201", "get_customer", { customer: "ENV-1010" }, ["un envío, no de un cliente", "CLI-000, o su nombre"]],
    ["USR-101", "get_route", { route_id: "ENV-1008" }, ["un envío, no de una ruta", "RUT-00"]],
    ["USR-401", "get_payroll", { employee: "USR-201" }, ["un usuario, no de un empleado", "EMP-000, o su nombre"]],
    ["USR-201", "request_refund", { shipment_id: "TIC-001", amount_mxn: 100 }, ["un ticket, no de un envío", "ENV-0000"]],
    ["USR-302", "approve_refund", { refund_id: "ENV-1010" }, ["un envío, no de una solicitud", "REE-000"]],
    ["USR-302", "reject_refund", { refund_id: "TIC-001" }, ["un ticket, no de una solicitud", "REE-000"]],
    ["USR-201", "open_ticket", { subject: "Prueba", shipment_id: "CLI-002" }, ['customer_id="CLI-002"']],
    ["USR-201", "notify_team", { message: "Prueba", reference: "RUT-01" }, ["una ruta, no de un envío ni de un cliente", "TIC-000"]],
  ];
  await resetEvalsDatabase();
  const fingerprint = async () =>
    JSON.stringify((await db.query("SELECT (SELECT json_agg(t ORDER BY id) FROM tickets t) AS t, (SELECT json_agg(r ORDER BY id) FROM refunds r) AS r, (SELECT count(*) FROM notices) AS a")).rows);
  const before = await fingerprint();
  for (const [id, tool, parameters, parts] of WRONG_IDS) {
    const result = await sessions.find((session) => session.id === id)!.call(tool, parameters);
    check(`${tool} con ${JSON.stringify(parameters)} explica el error`, shouldExplain(result, ["no se buscó nada", ...parts], id));
  }
  check("ninguna de esas llamadas cambió los datos", (await fingerprint()) === before ? [] : ["los datos cambiaron"]);

  console.log("\nTotales");
  await db.query(`INSERT INTO tickets (customer_id, subject) SELECT 'CLI-002', 'Relleno ' || n FROM generate_series(1, ${MAX_ROWS + 5}) AS n`);
  const truncationProblems: string[] = [];
  // Con el relleno, CLI-002 tiene uno original más, y los demás clientes suman cuatro.
  for (const [id, parameters, total] of [["USR-201", {}, MAX_ROWS + 10], ["USR-201", { customer_id: "CLI-002" }, MAX_ROWS + 6], ["USR-002", {}, MAX_ROWS + 6]] as [string, object, number][]) {
    const { text } = await sessions.find((session) => session.id === id)!.call("get_tickets", { ...parameters });
    const [first, ...lines] = text.split("\n");
    if (!first!.endsWith(`: ${total}. Solo se muestran los primeros ${MAX_ROWS}.`)) truncationProblems.push(`${id}: "${first}"`);
    if (lines.length !== MAX_ROWS) truncationProblems.push(`${id}: mostró ${lines.length}`);
  }
  check(`si hay más de ${MAX_ROWS}, la lista se corta y el total sigue siendo el real`, truncationProblems);
  const route = await sessions.find(({ id }) => id === "USR-101")!.call("get_route");
  const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM routes WHERE courier_id = 'EMP-006'");
  check("la lista de rutas también empieza con su total", route.text.startsWith(`Total de rutas: ${rows[0]!.n}.\n`) ? [] : [route.text]);
  await resetEvalsDatabase();
}
