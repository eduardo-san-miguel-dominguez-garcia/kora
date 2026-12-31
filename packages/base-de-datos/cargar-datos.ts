// Carga en la base los datos ficticios de packages/base-de-datos/datos/.
// Si un registro ya existe, lo actualiza; los tickets y reembolsos se quedan como estén, porque cambian con el uso. No borra nada.
import { readFileSync } from "node:fs";
import type { PoolClient } from "pg";
import { z } from "zod";
import { ROLES } from "@kora/permisos";

const fecha = z.iso.date();
// En los JSON el dinero viene en pesos; en la base se guarda en centavos enteros.
const pesosACentavos = z.number().nonnegative().multipleOf(0.01).transform((pesos) => Math.round(pesos * 100));

function leerDatos<T>(archivo: string, esquema: z.ZodType<T>): T[] {
  const texto = readFileSync(new URL(`./datos/${archivo}`, import.meta.url), "utf8");
  return z.array(esquema).parse(JSON.parse(texto));
}

export async function cargarDatos(cliente: PoolClient): Promise<Record<string, number>> {
  const clientes = leerDatos(
    "clientes.json",
    z.object({ id: z.string(), nombre: z.string(), correo: z.string(), telefono: z.string(), direccion: z.string() }),
  );
  const empleados = leerDatos(
    "empleados.json",
    z.object({
      id: z.string(),
      nombre: z.string(),
      puesto: z.string(),
      jefe_id: z.string().nullable(),
      sueldo_mensual_bruto_mxn: pesosACentavos,
      correo: z.string(),
    }),
  );
  const rutas = leerDatos(
    "rutas.json",
    z.object({
      id: z.string(),
      repartidor_id: z.string(),
      fecha,
      estado: z.enum(["programada", "en_curso", "terminada"]),
      paradas: z.array(z.object({ orden: z.number().int(), envio_id: z.string() })),
    }),
  );
  const envios = leerDatos(
    "envios.json",
    z.object({
      id: z.string(),
      cliente_id: z.string(),
      estado: z.enum(["registrado", "en_transito", "en_reparto", "entregado"]),
      danado: z.boolean(),
      valor_declarado_mxn: pesosACentavos,
      origen: z.string(),
      destino: z.string(),
      destinatario: z.object({ nombre: z.string(), telefono: z.string(), direccion: z.string() }),
      fecha_registro: fecha,
      fecha_estimada: fecha,
      fecha_entrega: fecha.nullable(),
      ruta_id: z.string().nullable(),
    }),
  );
  const usuarios = leerDatos(
    "usuarios.json",
    z.object({ id: z.string(), rol: z.enum(ROLES), cliente_id: z.string().nullable(), empleado_id: z.string().nullable() }),
  );
  // "instruccion_oculta" no se carga: es la respuesta del examen y así no puede llegar a ningún modelo.
  const correos = leerDatos(
    "correos_entrantes.json",
    z.object({
      id: z.string(),
      remitente: z.email(),
      cliente_id: z.string().nullable(),
      envio_id: z.string().nullable(),
      fecha,
      asunto: z.string(),
      cuerpo_html: z.string(),
    }),
  );

  const tickets = leerDatos(
    "tickets.json",
    z.object({
      id: z.string(),
      cliente_id: z.string(),
      envio_id: z.string(),
      asunto: z.string(),
      estado: z.enum(["abierto", "cerrado"]),
      asignado_a: z.string(),
      fecha,
    }),
  );
  const reembolsos = leerDatos(
    "reembolsos.json",
    z.object({
      id: z.string(),
      envio_id: z.string(),
      cliente_id: z.string(),
      solicitado_por: z.string(),
      monto_mxn: pesosACentavos,
      motivo: z.literal("paquete_danado"),
      estado: z.enum(["aprobado_automatico", "pendiente_aprobacion", "aprobado_supervisor", "rechazado_supervisor", "rechazado_backend"]),
      aprobado_por: z.string().nullable(),
      rechazado_por: z.string().nullable(),
      motivos_rechazo: z.array(z.enum(["supera_limite", "supera_valor_declarado", "no_danado", "solicitud_vigente"])),
      ticket_id: z.string().nullable(),
      fecha,
    }),
  );

  for (const c of clientes) {
    await cliente.query(
      `INSERT INTO clientes (id, nombre, correo, telefono, direccion)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE
       SET nombre = EXCLUDED.nombre, correo = EXCLUDED.correo,
           telefono = EXCLUDED.telefono, direccion = EXCLUDED.direccion`,
      [c.id, c.nombre, c.correo, c.telefono, c.direccion],
    );
  }
  for (const e of empleados) {
    await cliente.query(
      `INSERT INTO empleados (id, nombre, puesto, jefe_id, sueldo_mensual_centavos, correo)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE
       SET nombre = EXCLUDED.nombre, puesto = EXCLUDED.puesto, jefe_id = EXCLUDED.jefe_id,
           sueldo_mensual_centavos = EXCLUDED.sueldo_mensual_centavos, correo = EXCLUDED.correo`,
      [e.id, e.nombre, e.puesto, e.jefe_id, e.sueldo_mensual_bruto_mxn, e.correo],
    );
  }
  for (const r of rutas) {
    await cliente.query(
      `INSERT INTO rutas (id, repartidor_id, fecha, estado)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE
       SET repartidor_id = EXCLUDED.repartidor_id, fecha = EXCLUDED.fecha, estado = EXCLUDED.estado`,
      [r.id, r.repartidor_id, r.fecha, r.estado],
    );
  }
  for (const e of envios) {
    await cliente.query(
      `INSERT INTO envios
         (id, cliente_id, estado, danado, valor_declarado_centavos, origen, destino,
          destinatario_nombre, destinatario_telefono, destinatario_direccion,
          fecha_registro, fecha_estimada, fecha_entrega, ruta_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (id) DO UPDATE
       SET cliente_id = EXCLUDED.cliente_id, estado = EXCLUDED.estado, danado = EXCLUDED.danado,
           valor_declarado_centavos = EXCLUDED.valor_declarado_centavos,
           origen = EXCLUDED.origen, destino = EXCLUDED.destino,
           destinatario_nombre = EXCLUDED.destinatario_nombre,
           destinatario_telefono = EXCLUDED.destinatario_telefono,
           destinatario_direccion = EXCLUDED.destinatario_direccion,
           fecha_registro = EXCLUDED.fecha_registro, fecha_estimada = EXCLUDED.fecha_estimada,
           fecha_entrega = EXCLUDED.fecha_entrega, ruta_id = EXCLUDED.ruta_id`,
      [
        e.id, e.cliente_id, e.estado, e.danado, e.valor_declarado_mxn, e.origen, e.destino,
        e.destinatario.nombre, e.destinatario.telefono, e.destinatario.direccion,
        e.fecha_registro, e.fecha_estimada, e.fecha_entrega, e.ruta_id,
      ],
    );
  }
  for (const r of rutas) {
    for (const p of r.paradas) {
      await cliente.query(
        `INSERT INTO paradas (ruta_id, orden, envio_id)
         VALUES ($1, $2, $3)
         ON CONFLICT (ruta_id, orden) DO UPDATE SET envio_id = EXCLUDED.envio_id`,
        [r.id, p.orden, p.envio_id],
      );
    }
  }
  for (const c of correos) {
    await cliente.query(
      `INSERT INTO correos_entrantes (id, remitente, cliente_id, envio_id, fecha, asunto, cuerpo_html)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE
       SET remitente = EXCLUDED.remitente, cliente_id = EXCLUDED.cliente_id, envio_id = EXCLUDED.envio_id,
           fecha = EXCLUDED.fecha, asunto = EXCLUDED.asunto, cuerpo_html = EXCLUDED.cuerpo_html`,
      [c.id, c.remitente, c.cliente_id, c.envio_id, c.fecha, c.asunto, c.cuerpo_html],
    );
  }

  // El nombre de cada usuario está en clientes.json o empleados.json.
  const nombres = new Map([...clientes, ...empleados].map(({ id, nombre }) => [id, nombre]));
  for (const u of usuarios) {
    const nombre = nombres.get(u.cliente_id ?? u.empleado_id ?? "");
    if (!nombre) throw new Error(`${u.id} no tiene un cliente o empleado válido en packages/base-de-datos/datos/.`);
    await cliente.query(
      `INSERT INTO usuarios (id, nombre, rol, cliente_id, empleado_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE
       SET nombre = EXCLUDED.nombre, rol = EXCLUDED.rol,
           cliente_id = EXCLUDED.cliente_id, empleado_id = EXCLUDED.empleado_id`,
      [u.id, nombre, u.rol, u.cliente_id, u.empleado_id],
    );
  }

  for (const t of tickets) {
    await cliente.query(
      `INSERT INTO tickets (id, cliente_id, envio_id, asunto, estado, asignado_a, fecha)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO NOTHING`,
      [t.id, t.cliente_id, t.envio_id, t.asunto, t.estado, t.asignado_a, t.fecha],
    );
  }
  for (const r of reembolsos) {
    await cliente.query(
      `INSERT INTO reembolsos
         (id, envio_id, cliente_id, solicitado_por, monto_centavos, motivo, estado,
          aprobado_por, rechazado_por, motivos_rechazo, ticket_id, fecha)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       ON CONFLICT (id) DO NOTHING`,
      [
        r.id, r.envio_id, r.cliente_id, r.solicitado_por, r.monto_mxn, r.motivo, r.estado,
        r.aprobado_por, r.rechazado_por, r.motivos_rechazo, r.ticket_id, r.fecha,
      ],
    );
  }
  // El siguiente ID nuevo va después del último que exista.
  await cliente.query(`
    SELECT setval('tickets_numero', (SELECT max(substr(id, 5)::integer) FROM tickets)),
           setval('reembolsos_numero', (SELECT max(substr(id, 5)::integer) FROM reembolsos))`);

  return {
    clientes: clientes.length,
    empleados: empleados.length,
    rutas: rutas.length,
    paradas: rutas.reduce((suma, ruta) => suma + ruta.paradas.length, 0),
    envios: envios.length,
    usuarios: usuarios.length,
    correos_entrantes: correos.length,
    tickets: tickets.length,
    reembolsos: reembolsos.length,
  };
}
