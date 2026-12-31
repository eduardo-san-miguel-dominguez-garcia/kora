// Las tablas de Kora y cómo dejarlas listas. Sirve igual para la base del demo y para la de las evals.
import pg, { type PoolClient } from "pg";
import { config } from "@kora/common/config";
import { loadData } from "./load-data.ts";
import { connection } from "./connection.ts";
import { DIMENSIONS } from "./vectors.ts";

const TABLES = `
  CREATE TABLE IF NOT EXISTS users (
    id          text PRIMARY KEY,
    name        text NOT NULL,
    role        text NOT NULL,
    customer_id text,
    employee_id text
  );

  CREATE TABLE IF NOT EXISTS messages (
    id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    date           timestamptz NOT NULL DEFAULT now(),
    message        text NOT NULL,
    response       text,
    model          text NOT NULL,
    prompt_version text NOT NULL,
    input_tokens   integer,
    output_tokens  integer,
    duration_ms    integer NOT NULL,
    error          text
  );

  CREATE TABLE IF NOT EXISTS evaluations (
    id                 integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    date               timestamptz NOT NULL DEFAULT now(),
    step               integer NOT NULL,
    provider           text NOT NULL,
    model              text NOT NULL,
    prompt_version     text NOT NULL,
    prompt_fingerprint text NOT NULL,
    approved           boolean NOT NULL,
    cases              jsonb NOT NULL
  );

  -- Paso 3. En los registros anteriores estas columnas quedan vacías.
  ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS user_id            text REFERENCES users (id),
    ADD COLUMN IF NOT EXISTS role               text,
    ADD COLUMN IF NOT EXISTS prompt_fingerprint text;

  ALTER TABLE evaluations
    ADD COLUMN IF NOT EXISTS evals_fingerprint text;

  -- Paso 4. Son unas 120 filas, así que no hace falta un índice vectorial.
  CREATE EXTENSION IF NOT EXISTS vector;

  CREATE TABLE IF NOT EXISTS points (
    document      text NOT NULL,
    title         text NOT NULL,
    version       text NOT NULL,
    section       integer NOT NULL,
    section_title text NOT NULL,
    section_text  text NOT NULL,
    point         text NOT NULL,
    text          text NOT NULL,
    embed_model   text NOT NULL,
    embedding     vector(${DIMENSIONS}) NOT NULL,
    PRIMARY KEY (document, point)
  );

  ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS retrieved_sections jsonb,
    ADD COLUMN IF NOT EXISTS cited_sections     jsonb,
    ADD COLUMN IF NOT EXISTS invalid_citations  jsonb;

  ALTER TABLE evaluations
    ADD COLUMN IF NOT EXISTS search_fingerprint text,
    ADD COLUMN IF NOT EXISTS reasoning          text;

  -- Paso 5. El dinero va en centavos enteros.
  CREATE TABLE IF NOT EXISTS customers (
    id      text PRIMARY KEY,
    name    text NOT NULL,
    email   text NOT NULL,
    phone   text NOT NULL,
    address text NOT NULL
  );

  CREATE TABLE IF NOT EXISTS employees (
    id                   text PRIMARY KEY,
    name                 text NOT NULL,
    job_title            text NOT NULL,
    manager_id           text REFERENCES employees (id),
    monthly_salary_cents integer NOT NULL,
    email                text NOT NULL
  );

  CREATE TABLE IF NOT EXISTS routes (
    id         text PRIMARY KEY,
    courier_id text NOT NULL REFERENCES employees (id),
    date       date NOT NULL,
    status     text NOT NULL
  );

  CREATE TABLE IF NOT EXISTS shipments (
    id                   text PRIMARY KEY,
    customer_id          text NOT NULL REFERENCES customers (id),
    status               text NOT NULL,
    damaged              boolean NOT NULL,
    declared_value_cents integer NOT NULL,
    origin               text NOT NULL,
    destination          text NOT NULL,
    recipient_name       text NOT NULL,
    recipient_phone      text NOT NULL,
    recipient_address    text NOT NULL,
    registration_date    date NOT NULL,
    estimated_date       date NOT NULL,
    delivery_date        date,
    route_id             text REFERENCES routes (id)
  );

  CREATE TABLE IF NOT EXISTS stops (
    route_id    text NOT NULL REFERENCES routes (id),
    sequence    integer NOT NULL,
    shipment_id text NOT NULL REFERENCES shipments (id),
    PRIMARY KEY (route_id, sequence)
  );

  ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS tools         jsonb,
    ADD COLUMN IF NOT EXISTS empty_retries integer;

  ALTER TABLE evaluations
    ADD COLUMN IF NOT EXISTS tools_fingerprint text,
    ADD COLUMN IF NOT EXISTS temperature       text;

  -- Paso 6. "notices" y "security_log" empiezan vacías: solo se llenan con el uso.
  CREATE TABLE IF NOT EXISTS inbound_emails (
    id          text PRIMARY KEY,
    sender      text NOT NULL,
    customer_id text REFERENCES customers (id),
    shipment_id text REFERENCES shipments (id),
    date        date NOT NULL,
    subject     text NOT NULL,
    body_html   text NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notices (
    id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    date      timestamptz NOT NULL DEFAULT now(),
    origin    text NOT NULL,
    user_id   text REFERENCES users (id),
    message   text NOT NULL,
    reference text NOT NULL
  );

  CREATE TABLE IF NOT EXISTS security_log (
    id        integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    date      timestamptz NOT NULL DEFAULT now(),
    channel   text NOT NULL,
    reference text NOT NULL
  );

  ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS email_id        text REFERENCES inbound_emails (id),
    ADD COLUMN IF NOT EXISTS attack_detected boolean,
    -- Las que no encontró la búsqueda y se agregaron por ser del mismo documento.
    ADD COLUMN IF NOT EXISTS added_sections  jsonb;

  ALTER TABLE evaluations
    ADD COLUMN IF NOT EXISTS guardrails_fingerprint text;

  -- Paso 7.
  CREATE TABLE IF NOT EXISTS conversations (
    id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    date    timestamptz NOT NULL DEFAULT now(),
    user_id text NOT NULL REFERENCES users (id)
  );

  ALTER TABLE messages
    ADD COLUMN IF NOT EXISTS conversation_id uuid REFERENCES conversations (id),
    -- Tokens de entrada de la petición más grande que se le hizo al modelo para contestar.
    ADD COLUMN IF NOT EXISTS largest_request integer;

  CREATE INDEX IF NOT EXISTS messages_by_conversation ON messages (conversation_id, id);

  -- Dan el número de los ID: TIC-006, REE-008.
  CREATE SEQUENCE IF NOT EXISTS tickets_number;
  CREATE SEQUENCE IF NOT EXISTS refunds_number;

  -- "customer_id" y "shipment_id" quedan vacíos si no aplican. "opened_by" queda vacío en los datos originales.
  CREATE TABLE IF NOT EXISTS tickets (
    id          text PRIMARY KEY DEFAULT 'TIC-' || to_char(nextval('tickets_number'), 'FM999999000'),
    customer_id text REFERENCES customers (id),
    shipment_id text REFERENCES shipments (id),
    subject     text NOT NULL,
    status      text NOT NULL DEFAULT 'open',
    assigned_to text REFERENCES employees (id),
    opened_by   text REFERENCES users (id),
    date        date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Mexico_City')::date
  );

  CREATE TABLE IF NOT EXISTS refunds (
    id                text PRIMARY KEY DEFAULT 'REE-' || to_char(nextval('refunds_number'), 'FM999999000'),
    shipment_id       text NOT NULL REFERENCES shipments (id),
    customer_id       text NOT NULL REFERENCES customers (id),
    requested_by      text NOT NULL REFERENCES users (id),
    amount_cents      integer NOT NULL,
    reason            text NOT NULL DEFAULT 'damaged_package',
    status            text NOT NULL,
    approved_by       text REFERENCES users (id),
    rejected_by       text REFERENCES users (id),
    rejection_reasons text[] NOT NULL DEFAULT '{}',
    ticket_id         text REFERENCES tickets (id),
    date              date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Mexico_City')::date
  );

  -- Así, al vaciar la tabla con RESTART IDENTITY, su número también vuelve a empezar.
  ALTER SEQUENCE tickets_number OWNED BY tickets.id;
  ALTER SEQUENCE refunds_number OWNED BY refunds.id;

  -- La base misma impide dos solicitudes vigentes para un paquete, aunque fallara el código.
  CREATE UNIQUE INDEX IF NOT EXISTS one_active_refund_per_shipment ON refunds (shipment_id)
    WHERE status IN ('auto_approved', 'pending_approval', 'supervisor_approved');

  -- Paso 8. "key" es una huella de la pregunta y de todo lo que afecta la respuesta.
  CREATE TABLE IF NOT EXISTS cache (
    key       text PRIMARY KEY,
    date      timestamptz NOT NULL DEFAULT now(),
    response  text NOT NULL,
    citations jsonb NOT NULL
  );

  ALTER TABLE messages
    -- "cache", "direct" o "model". Queda vacío en los registros anteriores y si no se tomó ninguno.
    ADD COLUMN IF NOT EXISTS path text,
    -- Una consulta directa no usa modelo ni prompt.
    ALTER COLUMN model DROP NOT NULL,
    ALTER COLUMN prompt_version DROP NOT NULL;

  ALTER TABLE evaluations
    ADD COLUMN IF NOT EXISTS router_fingerprint text;
`;

export async function createDatabaseIfMissing(): Promise<void> {
  // CREATE DATABASE se ejecuta conectado a otra base. "postgres" solo se usa para eso.
  const client = new pg.Client({ ...connection, database: "postgres" });
  await client.connect();
  try {
    const { rowCount } = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [config.DB_NAME]);
    if (rowCount) return;
    await client.query(`CREATE DATABASE ${client.escapeIdentifier(config.DB_NAME)}`);
    console.log(`Base "${config.DB_NAME}" creada.`);
  } finally {
    await client.end();
  }
}

export async function createTables(client: PoolClient): Promise<void> {
  await client.query(TABLES);
}

// Regresa los datos a su estado original y vacía lo que se llena con el uso.
// No toca "evaluations" ni "points", que tiene los documentos.
export async function resetData(client: PoolClient): Promise<Record<string, number>> {
  await client.query(`
    TRUNCATE cache, messages, conversations, notices, security_log, refunds, tickets,
             inbound_emails, stops, shipments, routes, employees, customers, users
    RESTART IDENTITY`);
  return loadData(client);
}
