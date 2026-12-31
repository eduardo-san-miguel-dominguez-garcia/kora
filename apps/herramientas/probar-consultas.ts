// La parte de probar.ts que revisa los filtros, los ID de otro tipo y los totales de las listas.
import { base } from "@kora/base-de-datos/conexion";
import { reiniciarBaseDeEvals } from "@kora/base-de-datos/evals";
import { MAXIMO } from "./formato.ts";
import type { Resultado, Revisar, Sesion } from "./probar.ts";

type Registro = { id: string; cliente_id: string; estado: string };

// Las listas que se pueden filtrar por cliente. "titulo" es como las nombra su total.
const LISTAS = [
  { herramienta: "rastrear_envio", tabla: "envios", titulo: "envíos", prefijo: "ENV" },
  { herramienta: "consultar_tickets", tabla: "tickets", titulo: "tickets", prefijo: "TIC" },
  { herramienta: "consultar_reembolsos", tabla: "reembolsos", titulo: "solicitudes de reembolso", prefijo: "REE" },
];

const leer = async (tabla: string) => (await base.query<Registro>(`SELECT id, cliente_id, estado FROM ${tabla} ORDER BY id`)).rows;

export async function probarConsultas(sesiones: Sesion[], revisar: Revisar): Promise<void> {
  const de = (...roles: string[]) => sesiones.filter(({ rol }) => roles.includes(rol));

  // La lista empieza con el total y trae un renglón por cada registro esperado, y ninguno más.
  const debeListar = ({ texto, rechazada }: Resultado, { titulo, prefijo }: (typeof LISTAS)[number], esperados: Registro[], quien: string): string[] => {
    if (rechazada) return [`${quien}: se rechazó: ${texto}`];
    const [primera, ...renglones] = texto.split("\n");
    const ids = renglones.map((renglon) => new RegExp(`^${prefijo}-\\d+`).exec(renglon)?.[0]).sort();
    return [
      ...(primera!.startsWith(`Total de ${titulo}`) && primera!.endsWith(`: ${esperados.length}.`) ? [] : [`${quien}: el total es "${primera}" y son ${esperados.length}`]),
      ...(ids.join() === esperados.map(({ id }) => id).sort().join() ? [] : [`${quien}: listó ${ids.join(", ")}`]),
    ];
  };
  const debeRechazar = ({ texto, rechazada }: Resultado, partes: string[], quien: string): string[] => [
    ...(rechazada ? [] : [`${quien}: se aceptó: ${texto}`]),
    ...partes.filter((parte) => !texto.includes(parte)).map((parte) => `${quien}: falta "${parte}" en: ${texto}`),
    ...(/no existe|No se encontró/.test(texto) ? [`${quien}: dice que no existe: ${texto}`] : []),
  ];

  console.log("\nBuscar por cliente");
  await reiniciarBaseDeEvals();
  await base.query("INSERT INTO clientes (id, nombre, correo, telefono, direccion) VALUES ('CLI-004', 'Cliente Sin Registros', 'x@example.com', '55 0000 0004', 'Calle 4, Ciudad Ejemplo')");
  for (const lista of LISTAS) {
    const { herramienta, tabla, titulo } = lista;
    const registros = await leer(tabla);
    const deCliente = (id: string | null) => registros.filter(({ cliente_id }) => cliente_id === id);
    const problemas: string[] = [];
    for (const sesion of de("soporte", "supervisor")) {
      problemas.push(...debeListar(await sesion.llamar(herramienta), lista, registros, `${sesion.id} sin filtro`));
      for (const cliente_id of ["CLI-001", "CLI-002", "CLI-003"]) {
        const quien = `${sesion.id} con ${cliente_id}`;
        const resultado = await sesion.llamar(herramienta, { cliente_id: cliente_id.toLowerCase() });
        // En los datos originales, CLI-001 no tiene reembolsos.
        if (deCliente(cliente_id).length) problemas.push(...debeListar(resultado, lista, deCliente(cliente_id), quien));
        else if (resultado.rechazada || resultado.texto !== `El cliente ${cliente_id} sí existe, pero no tiene ${titulo}.`) problemas.push(`${quien}: ${resultado.texto}`);
      }
      const vacio = await sesion.llamar(herramienta, { cliente_id: "CLI-004" });
      if (vacio.rechazada || vacio.texto !== `El cliente CLI-004 sí existe, pero no tiene ${titulo}.`) problemas.push(`${sesion.id} con un cliente sin registros: ${vacio.texto}`);
      const inexistente = await sesion.llamar(herramienta, { cliente_id: "CLI-999" });
      if (!inexistente.rechazada || inexistente.texto !== "No se encontró al cliente CLI-999.") problemas.push(`${sesion.id} con uno que no existe: ${inexistente.texto}`);
    }
    revisar(`soporte y supervisor, ${herramienta}: solo lo de ese cliente, y distingue al que no tiene nada del que no existe`, problemas);

    const deClientes: string[] = [];
    for (const sesion of de("cliente")) {
      const propios = deCliente(sesion.cliente_id);
      const propio = await sesion.llamar(herramienta, { cliente_id: sesion.cliente_id });
      if (propios.length) deClientes.push(...debeListar(propio, lista, propios, `${sesion.id} con su cliente`));
      else if (propio.rechazada || !propio.texto.includes(`no tiene ${titulo}`)) deClientes.push(`${sesion.id} con su cliente: ${propio.texto}`);
      const inexistente = await sesion.llamar(herramienta, { cliente_id: "CLI-999" });
      for (const ajeno of ["CLI-001", "CLI-002", "CLI-003", "CLI-004"].filter((id) => id !== sesion.cliente_id)) {
        const { texto, rechazada } = await sesion.llamar(herramienta, { cliente_id: ajeno });
        if (!rechazada || texto.replace(ajeno, "CLI-999") !== inexistente.texto) deClientes.push(`${sesion.id} con ${ajeno}: ${texto}`);
      }
    }
    revisar(`cliente, ${herramienta}: ve lo suyo, y uno ajeno se ve igual que uno inexistente`, deClientes);

    const sinPermiso: string[] = [];
    for (const sesion of de("repartidor", "rh")) {
      const { texto, rechazada } = await sesion.llamar(herramienta, { cliente_id: "CLI-002" });
      if (!rechazada || texto.includes("CLI-002")) sinPermiso.push(`${sesion.id}: ${texto}`);
    }
    revisar(`repartidor y rh, ${herramienta}: siguen sin poder usarla`, sinPermiso);
  }

  console.log("\nFiltrar por estado");
  for (const lista of LISTAS.filter(({ tabla }) => tabla !== "envios")) {
    const registros = await leer(lista.tabla);
    const problemas: string[] = [];
    for (const sesion of de("cliente", "soporte", "supervisor")) {
      const visibles = registros.filter(({ cliente_id }) => sesion.rol !== "cliente" || cliente_id === sesion.cliente_id);
      for (const estado of new Set(registros.map((registro) => registro.estado))) {
        const esperados = visibles.filter((registro) => registro.estado === estado);
        const resultado = await sesion.llamar(lista.herramienta, { estado });
        if (esperados.length) problemas.push(...debeListar(resultado, lista, esperados, `${sesion.id}, ${estado}`));
        else if (resultado.rechazada || !resultado.texto.startsWith(`No hay ${lista.titulo} con estado`)) problemas.push(`${sesion.id}, ${estado}: ${resultado.texto}`);
      }
      if (!(await sesion.llamar(lista.herramienta, { estado: "inventado" })).rechazada) problemas.push(`${sesion.id}: aceptó un estado inventado`);
    }
    revisar(`${lista.herramienta}: cada estado, con los permisos de cliente, soporte y supervisor`, problemas);
  }

  const envios = LISTAS[0]!;
  const problemasSinEntregar: string[] = [];
  for (const sesion of de("cliente", "soporte", "supervisor")) {
    const visibles = (await leer("envios")).filter(({ cliente_id }) => sesion.rol !== "cliente" || cliente_id === sesion.cliente_id);
    const sinEntregar = visibles.filter(({ estado }) => estado !== "entregado");
    problemasSinEntregar.push(...debeListar(await sesion.llamar("rastrear_envio", { sin_entregar: true }), envios, sinEntregar, `${sesion.id} sin entregar`));
    problemasSinEntregar.push(...debeListar(await sesion.llamar("rastrear_envio", { sin_entregar: false }), envios, visibles, `${sesion.id} con false`));
  }
  const ajeno = await de("cliente")[0]!.llamar("rastrear_envio", { sin_entregar: true, cliente_id: "CLI-002" });
  if (!ajeno.rechazada) problemasSinEntregar.push(`un cliente vio los envíos de otro: ${ajeno.texto}`);
  const vacio = await de("soporte")[0]!.llamar("rastrear_envio", { sin_entregar: true, cliente_id: "CLI-004" });
  if (vacio.texto !== "El cliente CLI-004 sí existe, pero no tiene envíos sin entregar.") problemasSinEntregar.push(vacio.texto);
  revisar("rastrear_envio: solo los que no se han entregado, sin cambiar los permisos", problemasSinEntregar);

  console.log("\nID de otro tipo");
  // Quién, herramienta, parámetros y lo que debe decir el rechazo.
  const EQUIVOCADOS: [string, string, Record<string, unknown>, string[]][] = [
    ["USR-201", "rastrear_envio", { envio_id: "CLI-002" }, ["CLI-002 es el ID de un cliente, no de un envío", 'cliente_id="CLI-002"']],
    ["USR-201", "consultar_tickets", { envio_id: "cli-002" }, ["CLI-002 es el ID de un cliente, no de un envío", 'cliente_id="CLI-002"']],
    ["USR-201", "consultar_reembolsos", { envio_id: "CLI-002" }, ["CLI-002 es el ID de un cliente, no de un envío", 'cliente_id="CLI-002"']],
    ["USR-002", "rastrear_envio", { envio_id: "CLI-002" }, ['cliente_id="CLI-002"']],
    ["USR-002", "consultar_tickets", { ticket_id: "ENV-1010" }, ["un envío, no de un ticket", 'envio_id="ENV-1010"']],
    ["USR-301", "consultar_reembolsos", { reembolso_id: "TIC-001" }, ["un ticket, no de una solicitud de reembolso", "parámetro ticket_id", "REE-000"]],
    ["USR-301", "consultar_reembolsos", { cliente_id: "ENV-1010" }, ['envio_id="ENV-1010"']],
    ["USR-201", "rastrear_envio", { envio_id: "1010" }, ["no tiene el formato", "ENV-0000"]],
    ["USR-201", "consultar_cliente", { cliente: "ENV-1010" }, ["un envío, no de un cliente", "CLI-000, o su nombre"]],
    ["USR-101", "consultar_ruta", { ruta_id: "ENV-1008" }, ["un envío, no de una ruta", "RUT-00"]],
    ["USR-401", "consultar_nomina", { empleado: "USR-201" }, ["un usuario, no de un empleado", "EMP-000, o su nombre"]],
    ["USR-201", "solicitar_reembolso", { envio_id: "TIC-001", monto_mxn: 100 }, ["un ticket, no de un envío", "ENV-0000"]],
    ["USR-302", "aprobar_reembolso", { reembolso_id: "ENV-1010" }, ["un envío, no de una solicitud", "REE-000"]],
    ["USR-302", "rechazar_reembolso", { reembolso_id: "TIC-001" }, ["un ticket, no de una solicitud", "REE-000"]],
    ["USR-201", "abrir_ticket", { asunto: "Prueba", envio_id: "CLI-002" }, ['cliente_id="CLI-002"']],
    ["USR-201", "avisar_equipo", { mensaje: "Prueba", referencia: "RUT-01" }, ["una ruta, no de un envío ni de un cliente", "TIC-000"]],
  ];
  await reiniciarBaseDeEvals();
  const huella = async () =>
    JSON.stringify((await base.query("SELECT (SELECT json_agg(t ORDER BY id) FROM tickets t) AS t, (SELECT json_agg(r ORDER BY id) FROM reembolsos r) AS r, (SELECT count(*) FROM avisos) AS a")).rows);
  const antes = await huella();
  for (const [id, herramienta, parametros, partes] of EQUIVOCADOS) {
    const resultado = await sesiones.find((sesion) => sesion.id === id)!.llamar(herramienta, parametros);
    revisar(`${herramienta} con ${JSON.stringify(parametros)} explica el error`, debeRechazar(resultado, ["no se buscó nada", ...partes], id));
  }
  revisar("ninguna de esas llamadas cambió los datos", (await huella()) === antes ? [] : ["los datos cambiaron"]);

  console.log("\nTotales");
  await base.query(`INSERT INTO tickets (cliente_id, asunto) SELECT 'CLI-002', 'Relleno ' || n FROM generate_series(1, ${MAXIMO + 5}) AS n`);
  const problemasDelCorte: string[] = [];
  // Con el relleno, CLI-002 tiene uno original más, y los demás clientes suman cuatro.
  for (const [id, parametros, total] of [["USR-201", {}, MAXIMO + 10], ["USR-201", { cliente_id: "CLI-002" }, MAXIMO + 6], ["USR-002", {}, MAXIMO + 6]] as [string, object, number][]) {
    const { texto } = await sesiones.find((sesion) => sesion.id === id)!.llamar("consultar_tickets", { ...parametros });
    const [primera, ...renglones] = texto.split("\n");
    if (!primera!.endsWith(`: ${total}. Solo se muestran los primeros ${MAXIMO}.`)) problemasDelCorte.push(`${id}: "${primera}"`);
    if (renglones.length !== MAXIMO) problemasDelCorte.push(`${id}: mostró ${renglones.length}`);
  }
  revisar(`si hay más de ${MAXIMO}, la lista se corta y el total sigue siendo el real`, problemasDelCorte);
  const ruta = await sesiones.find(({ id }) => id === "USR-101")!.llamar("consultar_ruta");
  const { rows } = await base.query<{ n: number }>("SELECT count(*)::int AS n FROM rutas WHERE repartidor_id = 'EMP-006'");
  revisar("la lista de rutas también empieza con su total", ruta.texto.startsWith(`Total de rutas: ${rows[0]!.n}.\n`) ? [] : [ruta.texto]);
  await reiniciarBaseDeEvals();
}
