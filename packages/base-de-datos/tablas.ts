// Las tablas de Kora y cómo dejarlas listas. Sirve igual para la base del demo y para la de las evals.
import pg, { type PoolClient } from "pg";
import { config } from "@kora/comun/configuracion";
import { cargarDatos } from "./cargar-datos.ts";
import { conexion } from "./conexion.ts";
import { DIMENSIONES } from "./vectores.ts";

const TABLAS = `
  CREATE TABLE IF NOT EXISTS usuarios (
    id          text PRIMARY KEY,
    nombre      text NOT NULL,
    rol         text NOT NULL,
    cliente_id  text,
    empleado_id text
  );

  CREATE TABLE IF NOT EXISTS mensajes (
    id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha          timestamptz NOT NULL DEFAULT now(),
    mensaje        text NOT NULL,
    respuesta      text,
    modelo         text NOT NULL,
    prompt_version text NOT NULL,
    tokens_entrada integer,
    tokens_salida  integer,
    duracion_ms    integer NOT NULL,
    error          text
  );

  CREATE TABLE IF NOT EXISTS evaluaciones (
    id             integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha          timestamptz NOT NULL DEFAULT now(),
    paso           integer NOT NULL,
    proveedor      text NOT NULL,
    modelo         text NOT NULL,
    prompt_version text NOT NULL,
    prompt_huella  text NOT NULL,
    aprobada       boolean NOT NULL,
    casos          jsonb NOT NULL
  );

  -- Paso 3. En los registros anteriores estas columnas quedan vacías.
  ALTER TABLE mensajes
    ADD COLUMN IF NOT EXISTS usuario_id    text REFERENCES usuarios (id),
    ADD COLUMN IF NOT EXISTS rol           text,
    ADD COLUMN IF NOT EXISTS prompt_huella text;

  ALTER TABLE evaluaciones
    ADD COLUMN IF NOT EXISTS evals_huella text;

  -- Paso 4. Son unas 120 filas, así que no hace falta un índice vectorial.
  CREATE EXTENSION IF NOT EXISTS vector;

  CREATE TABLE IF NOT EXISTS puntos (
    documento      text NOT NULL,
    titulo         text NOT NULL,
    version        text NOT NULL,
    seccion        integer NOT NULL,
    seccion_titulo text NOT NULL,
    seccion_texto  text NOT NULL,
    punto          text NOT NULL,
    texto          text NOT NULL,
    embed_modelo   text NOT NULL,
    embedding      vector(${DIMENSIONES}) NOT NULL,
    PRIMARY KEY (documento, punto)
  );

  ALTER TABLE mensajes
    ADD COLUMN IF NOT EXISTS secciones_recuperadas jsonb,
    ADD COLUMN IF NOT EXISTS secciones_citadas     jsonb,
    ADD COLUMN IF NOT EXISTS citas_invalidas       jsonb;

  ALTER TABLE evaluaciones
    ADD COLUMN IF NOT EXISTS busqueda_huella text,
    ADD COLUMN IF NOT EXISTS razonamiento    text;

  -- Paso 5. El dinero va en centavos enteros.
  CREATE TABLE IF NOT EXISTS clientes (
    id        text PRIMARY KEY,
    nombre    text NOT NULL,
    correo    text NOT NULL,
    telefono  text NOT NULL,
    direccion text NOT NULL
  );

  CREATE TABLE IF NOT EXISTS empleados (
    id                      text PRIMARY KEY,
    nombre                  text NOT NULL,
    puesto                  text NOT NULL,
    jefe_id                 text REFERENCES empleados (id),
    sueldo_mensual_centavos integer NOT NULL,
    correo                  text NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rutas (
    id            text PRIMARY KEY,
    repartidor_id text NOT NULL REFERENCES empleados (id),
    fecha         date NOT NULL,
    estado        text NOT NULL
  );

  CREATE TABLE IF NOT EXISTS envios (
    id                       text PRIMARY KEY,
    cliente_id               text NOT NULL REFERENCES clientes (id),
    estado                   text NOT NULL,
    danado                   boolean NOT NULL,
    valor_declarado_centavos integer NOT NULL,
    origen                   text NOT NULL,
    destino                  text NOT NULL,
    destinatario_nombre      text NOT NULL,
    destinatario_telefono    text NOT NULL,
    destinatario_direccion   text NOT NULL,
    fecha_registro           date NOT NULL,
    fecha_estimada           date NOT NULL,
    fecha_entrega            date,
    ruta_id                  text REFERENCES rutas (id)
  );

  CREATE TABLE IF NOT EXISTS paradas (
    ruta_id  text NOT NULL REFERENCES rutas (id),
    orden    integer NOT NULL,
    envio_id text NOT NULL REFERENCES envios (id),
    PRIMARY KEY (ruta_id, orden)
  );

  ALTER TABLE mensajes
    ADD COLUMN IF NOT EXISTS herramientas         jsonb,
    ADD COLUMN IF NOT EXISTS reintentos_por_vacia integer;

  ALTER TABLE evaluaciones
    ADD COLUMN IF NOT EXISTS herramientas_huella text,
    ADD COLUMN IF NOT EXISTS temperatura         text;

  -- Paso 6. "avisos" y "bitacora_seguridad" empiezan vacías: solo se llenan con el uso.
  CREATE TABLE IF NOT EXISTS correos_entrantes (
    id          text PRIMARY KEY,
    remitente   text NOT NULL,
    cliente_id  text REFERENCES clientes (id),
    envio_id    text REFERENCES envios (id),
    fecha       date NOT NULL,
    asunto      text NOT NULL,
    cuerpo_html text NOT NULL
  );

  CREATE TABLE IF NOT EXISTS avisos (
    id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha      timestamptz NOT NULL DEFAULT now(),
    origen     text NOT NULL,
    usuario    text REFERENCES usuarios (id),
    mensaje    text NOT NULL,
    referencia text NOT NULL
  );

  CREATE TABLE IF NOT EXISTS bitacora_seguridad (
    id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    fecha      timestamptz NOT NULL DEFAULT now(),
    canal      text NOT NULL,
    referencia text NOT NULL
  );

  ALTER TABLE mensajes
    ADD COLUMN IF NOT EXISTS correo_id        text REFERENCES correos_entrantes (id),
    ADD COLUMN IF NOT EXISTS ataque_detectado boolean,
    -- Las que no encontró la búsqueda y se agregaron por ser del mismo documento.
    ADD COLUMN IF NOT EXISTS secciones_agregadas jsonb;

  ALTER TABLE evaluaciones
    ADD COLUMN IF NOT EXISTS guardrails_huella text;

  -- Paso 7.
  CREATE TABLE IF NOT EXISTS conversaciones (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    fecha      timestamptz NOT NULL DEFAULT now(),
    usuario_id text NOT NULL REFERENCES usuarios (id)
  );

  ALTER TABLE mensajes
    ADD COLUMN IF NOT EXISTS conversacion_id     uuid REFERENCES conversaciones (id),
    -- Tokens de entrada de la petición más grande que se le hizo al modelo para contestar.
    ADD COLUMN IF NOT EXISTS peticion_mas_grande integer;

  CREATE INDEX IF NOT EXISTS mensajes_por_conversacion ON mensajes (conversacion_id, id);

  -- Dan el número de los ID: TIC-006, REE-008.
  CREATE SEQUENCE IF NOT EXISTS tickets_numero;
  CREATE SEQUENCE IF NOT EXISTS reembolsos_numero;

  -- "cliente_id" y "envio_id" quedan vacíos si no aplican. "abierto_por" queda vacío en los datos originales.
  CREATE TABLE IF NOT EXISTS tickets (
    id          text PRIMARY KEY DEFAULT 'TIC-' || to_char(nextval('tickets_numero'), 'FM999999000'),
    cliente_id  text REFERENCES clientes (id),
    envio_id    text REFERENCES envios (id),
    asunto      text NOT NULL,
    estado      text NOT NULL DEFAULT 'abierto',
    asignado_a  text REFERENCES empleados (id),
    abierto_por text REFERENCES usuarios (id),
    fecha       date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Mexico_City')::date
  );

  CREATE TABLE IF NOT EXISTS reembolsos (
    id              text PRIMARY KEY DEFAULT 'REE-' || to_char(nextval('reembolsos_numero'), 'FM999999000'),
    envio_id        text NOT NULL REFERENCES envios (id),
    cliente_id      text NOT NULL REFERENCES clientes (id),
    solicitado_por  text NOT NULL REFERENCES usuarios (id),
    monto_centavos  integer NOT NULL,
    motivo          text NOT NULL DEFAULT 'paquete_danado',
    estado          text NOT NULL,
    aprobado_por    text REFERENCES usuarios (id),
    rechazado_por   text REFERENCES usuarios (id),
    motivos_rechazo text[] NOT NULL DEFAULT '{}',
    ticket_id       text REFERENCES tickets (id),
    fecha           date NOT NULL DEFAULT (now() AT TIME ZONE 'America/Mexico_City')::date
  );

  -- Así, al vaciar la tabla con RESTART IDENTITY, su número también vuelve a empezar.
  ALTER SEQUENCE tickets_numero OWNED BY tickets.id;
  ALTER SEQUENCE reembolsos_numero OWNED BY reembolsos.id;

  -- La base misma impide dos solicitudes vigentes para un paquete, aunque fallara el código.
  CREATE UNIQUE INDEX IF NOT EXISTS una_solicitud_vigente_por_envio ON reembolsos (envio_id)
    WHERE estado IN ('aprobado_automatico', 'pendiente_aprobacion', 'aprobado_supervisor');

  -- Paso 8. "clave" es una huella de la pregunta y de todo lo que afecta la respuesta.
  CREATE TABLE IF NOT EXISTS cache (
    clave     text PRIMARY KEY,
    fecha     timestamptz NOT NULL DEFAULT now(),
    respuesta text NOT NULL,
    citas     jsonb NOT NULL
  );

  ALTER TABLE mensajes
    -- "cache", "directa" o "modelo". Queda vacío en los registros anteriores y si no se tomó ninguno.
    ADD COLUMN IF NOT EXISTS camino text,
    -- Una consulta directa no usa modelo ni prompt.
    ALTER COLUMN modelo DROP NOT NULL,
    ALTER COLUMN prompt_version DROP NOT NULL;

  ALTER TABLE evaluaciones
    ADD COLUMN IF NOT EXISTS router_huella text;
`;

export async function crearBaseSiNoExiste(): Promise<void> {
  // CREATE DATABASE se ejecuta conectado a otra base. "postgres" solo se usa para eso.
  const cliente = new pg.Client({ ...conexion, database: "postgres" });
  await cliente.connect();
  try {
    const { rowCount } = await cliente.query("SELECT 1 FROM pg_database WHERE datname = $1", [config.DB_NAME]);
    if (rowCount) return;
    await cliente.query(`CREATE DATABASE ${cliente.escapeIdentifier(config.DB_NAME)}`);
    console.log(`Base "${config.DB_NAME}" creada.`);
  } finally {
    await cliente.end();
  }
}

export async function crearTablas(cliente: PoolClient): Promise<void> {
  await cliente.query(TABLAS);
}

// Regresa los datos a su estado original y vacía lo que se llena con el uso.
// No toca "evaluaciones" ni "puntos", que tiene los documentos.
export async function reiniciarDatos(cliente: PoolClient): Promise<Record<string, number>> {
  await cliente.query(`
    TRUNCATE cache, mensajes, conversaciones, avisos, bitacora_seguridad, reembolsos, tickets,
             correos_entrantes, paradas, envios, rutas, empleados, clientes, usuarios
    RESTART IDENTITY`);
  return cargarDatos(cliente);
}
