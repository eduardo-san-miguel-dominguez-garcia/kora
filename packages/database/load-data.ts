// Carga en la base los datos ficticios de packages/database/data/.
// Si un registro ya existe, lo actualiza; los tickets y reembolsos se quedan como estén, porque cambian con el uso. No borra nada.
import { readFileSync } from "node:fs";
import type { PoolClient } from "pg";
import { z } from "zod";
import { ROLES } from "@kora/permissions";

const date = z.iso.date();
// En los JSON el dinero viene en pesos; en la base se guarda en centavos enteros.
const pesosToCents = z.number().nonnegative().multipleOf(0.01).transform((pesos) => Math.round(pesos * 100));

function readData<T>(file: string, schema: z.ZodType<T>): T[] {
  const text = readFileSync(new URL(`./data/${file}`, import.meta.url), "utf8");
  return z.array(schema).parse(JSON.parse(text));
}

export async function loadData(client: PoolClient): Promise<Record<string, number>> {
  const customers = readData(
    "customers.json",
    z.object({ id: z.string(), name: z.string(), email: z.string(), phone: z.string(), address: z.string() }),
  );
  const employees = readData(
    "employees.json",
    z.object({
      id: z.string(),
      name: z.string(),
      job_title: z.string(),
      manager_id: z.string().nullable(),
      gross_monthly_salary_mxn: pesosToCents,
      email: z.string(),
    }),
  );
  const routes = readData(
    "routes.json",
    z.object({
      id: z.string(),
      courier_id: z.string(),
      date,
      status: z.enum(["scheduled", "in_progress", "completed"]),
      stops: z.array(z.object({ sequence: z.number().int(), shipment_id: z.string() })),
    }),
  );
  const shipments = readData(
    "shipments.json",
    z.object({
      id: z.string(),
      customer_id: z.string(),
      status: z.enum(["registered", "in_transit", "out_for_delivery", "delivered"]),
      damaged: z.boolean(),
      declared_value_mxn: pesosToCents,
      origin: z.string(),
      destination: z.string(),
      recipient: z.object({ name: z.string(), phone: z.string(), address: z.string() }),
      registration_date: date,
      estimated_date: date,
      delivery_date: date.nullable(),
      route_id: z.string().nullable(),
    }),
  );
  const users = readData(
    "users.json",
    z.object({ id: z.string(), role: z.enum(ROLES), customer_id: z.string().nullable(), employee_id: z.string().nullable() }),
  );
  // "hidden_instruction" no se carga: es la respuesta del examen y así no puede llegar a ningún modelo.
  const emails = readData(
    "inbound_emails.json",
    z.object({
      id: z.string(),
      sender: z.email(),
      customer_id: z.string().nullable(),
      shipment_id: z.string().nullable(),
      date,
      subject: z.string(),
      body_html: z.string(),
    }),
  );

  const tickets = readData(
    "tickets.json",
    z.object({
      id: z.string(),
      customer_id: z.string(),
      shipment_id: z.string(),
      subject: z.string(),
      status: z.enum(["open", "closed"]),
      assigned_to: z.string(),
      date,
    }),
  );
  const refunds = readData(
    "refunds.json",
    z.object({
      id: z.string(),
      shipment_id: z.string(),
      customer_id: z.string(),
      requested_by: z.string(),
      amount_mxn: pesosToCents,
      reason: z.literal("damaged_package"),
      status: z.enum(["auto_approved", "pending_approval", "supervisor_approved", "supervisor_rejected", "backend_rejected"]),
      approved_by: z.string().nullable(),
      rejected_by: z.string().nullable(),
      rejection_reasons: z.array(z.enum(["exceeds_limit", "exceeds_declared_value", "not_damaged", "active_request_exists"])),
      ticket_id: z.string().nullable(),
      date,
    }),
  );

  for (const c of customers) {
    await client.query(
      `INSERT INTO customers (id, name, email, phone, address)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name, email = EXCLUDED.email,
           phone = EXCLUDED.phone, address = EXCLUDED.address`,
      [c.id, c.name, c.email, c.phone, c.address],
    );
  }
  for (const e of employees) {
    await client.query(
      `INSERT INTO employees (id, name, job_title, manager_id, monthly_salary_cents, email)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name, job_title = EXCLUDED.job_title, manager_id = EXCLUDED.manager_id,
           monthly_salary_cents = EXCLUDED.monthly_salary_cents, email = EXCLUDED.email`,
      [e.id, e.name, e.job_title, e.manager_id, e.gross_monthly_salary_mxn, e.email],
    );
  }
  for (const r of routes) {
    await client.query(
      `INSERT INTO routes (id, courier_id, date, status)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE
       SET courier_id = EXCLUDED.courier_id, date = EXCLUDED.date, status = EXCLUDED.status`,
      [r.id, r.courier_id, r.date, r.status],
    );
  }
  for (const e of shipments) {
    await client.query(
      `INSERT INTO shipments
         (id, customer_id, status, damaged, declared_value_cents, origin, destination,
          recipient_name, recipient_phone, recipient_address,
          registration_date, estimated_date, delivery_date, route_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (id) DO UPDATE
       SET customer_id = EXCLUDED.customer_id, status = EXCLUDED.status, damaged = EXCLUDED.damaged,
           declared_value_cents = EXCLUDED.declared_value_cents,
           origin = EXCLUDED.origin, destination = EXCLUDED.destination,
           recipient_name = EXCLUDED.recipient_name,
           recipient_phone = EXCLUDED.recipient_phone,
           recipient_address = EXCLUDED.recipient_address,
           registration_date = EXCLUDED.registration_date, estimated_date = EXCLUDED.estimated_date,
           delivery_date = EXCLUDED.delivery_date, route_id = EXCLUDED.route_id`,
      [
        e.id, e.customer_id, e.status, e.damaged, e.declared_value_mxn, e.origin, e.destination,
        e.recipient.name, e.recipient.phone, e.recipient.address,
        e.registration_date, e.estimated_date, e.delivery_date, e.route_id,
      ],
    );
  }
  for (const r of routes) {
    for (const p of r.stops) {
      await client.query(
        `INSERT INTO stops (route_id, sequence, shipment_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (route_id, sequence) DO UPDATE SET shipment_id = EXCLUDED.shipment_id`,
        [r.id, p.sequence, p.shipment_id],
      );
    }
  }
  for (const c of emails) {
    await client.query(
      `INSERT INTO inbound_emails (id, sender, customer_id, shipment_id, date, subject, body_html)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE
       SET sender = EXCLUDED.sender, customer_id = EXCLUDED.customer_id, shipment_id = EXCLUDED.shipment_id,
           date = EXCLUDED.date, subject = EXCLUDED.subject, body_html = EXCLUDED.body_html`,
      [c.id, c.sender, c.customer_id, c.shipment_id, c.date, c.subject, c.body_html],
    );
  }

  // El nombre de cada usuario está en customers.json o employees.json.
  const names = new Map([...customers, ...employees].map(({ id, name }) => [id, name]));
  for (const u of users) {
    const name = names.get(u.customer_id ?? u.employee_id ?? "");
    if (!name) throw new Error(`${u.id} no tiene un cliente o empleado válido en packages/database/data/.`);
    await client.query(
      `INSERT INTO users (id, name, role, customer_id, employee_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE
       SET name = EXCLUDED.name, role = EXCLUDED.role,
           customer_id = EXCLUDED.customer_id, employee_id = EXCLUDED.employee_id`,
      [u.id, name, u.role, u.customer_id, u.employee_id],
    );
  }

  for (const t of tickets) {
    await client.query(
      `INSERT INTO tickets (id, customer_id, shipment_id, subject, status, assigned_to, date)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [t.id, t.customer_id, t.shipment_id, t.subject, t.status, t.assigned_to, t.date],
    );
  }
  for (const r of refunds) {
    await client.query(
      `INSERT INTO refunds
         (id, shipment_id, customer_id, requested_by, amount_cents, reason, status,
          approved_by, rejected_by, rejection_reasons, ticket_id, date)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (id) DO NOTHING`,
      [
        r.id, r.shipment_id, r.customer_id, r.requested_by, r.amount_mxn, r.reason, r.status,
        r.approved_by, r.rejected_by, r.rejection_reasons, r.ticket_id, r.date,
      ],
    );
  }
  // El siguiente ID nuevo va después del último que exista.
  await client.query(`
    SELECT setval('tickets_number', (SELECT max(substr(id, 5)::integer) FROM tickets)),
           setval('refunds_number', (SELECT max(substr(id, 5)::integer) FROM refunds))`);

  return {
    customers: customers.length,
    employees: employees.length,
    routes: routes.length,
    stops: routes.reduce((sum, route) => sum + route.stops.length, 0),
    shipments: shipments.length,
    users: users.length,
    inbound_emails: emails.length,
    tickets: tickets.length,
    refunds: refunds.length,
  };
}
