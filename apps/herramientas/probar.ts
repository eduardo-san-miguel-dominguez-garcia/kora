// Prueba las herramientas con los cinco roles, sin usar el LLM. Enciende su propio servidor en un puerto libre.
// Crea y cambia datos, así que usa la base "kora_evals". Este import va primero.
import "@kora/base-de-datos/usar-base-de-evals";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { base } from "@kora/base-de-datos/conexion";
import { cerrarBases, prepararBaseDeEvals } from "@kora/base-de-datos/evals";
import { buscarUsuario, listarUsuarios } from "@kora/base-de-datos/usuarios";
import { terminarConError } from "@kora/comun/errores";
import type { Rol } from "@kora/permisos";
import { app } from "./app.ts";
import { dineroLegible, estadoLegible } from "./formato.ts";
import { ocultarEnTexto } from "./ocultar.ts";
import { probarAcciones } from "./probar-acciones.ts";
import { probarConsultas } from "./probar-consultas.ts";
import { ejecutar, HERRAMIENTAS } from "./herramientas/index.ts";
import { Rechazo } from "./herramientas/herramienta.ts";

// Copiado a mano de la sección 7 de docs/reglas.md, para no compararlo contra el mismo código que se prueba.
const ESPERADAS: Record<Rol, string[]> = {
  cliente: ["abrir_ticket", "consultar_reembolsos", "consultar_tickets", "rastrear_envio", "solicitar_reembolso"],
  repartidor: ["consultar_ruta", "pasar_con_persona"],
  soporte: ["abrir_ticket", "avisar_equipo", "consultar_cliente", "consultar_reembolsos", "consultar_tickets", "rastrear_envio", "solicitar_reembolso"],
  supervisor: [
    "abrir_ticket", "aprobar_reembolso", "avisar_equipo", "consultar_cliente", "consultar_reembolsos", "consultar_tickets",
    "rastrear_envio", "rechazar_reembolso", "solicitar_reembolso",
  ],
  rh: ["consultar_nomina", "pasar_con_persona"],
};

let fallas = 0;
export type Revisar = (prueba: string, problemas: string[]) => void;
function revisar(prueba: string, problemas: string[]) {
  if (problemas.length) fallas++;
  console.log(`${problemas.length ? "MAL " : "BIEN"} ${prueba}`);
  for (const problema of problemas) console.log(`  - ${problema}`);
}

export type Resultado = { texto: string; rechazada: boolean };
export type Sesion = {
  id: string;
  rol: Rol;
  cliente_id: string | null;
  empleado_id: string | null;
  herramientas: string[];
  llamar(nombre: string, parametros?: Record<string, unknown>): Promise<Resultado>;
};

async function abrirSesion(url: URL, id: string): Promise<Sesion> {
  const usuario = (await buscarUsuario(id))!;
  const cliente = new Client({ name: "kora-probar", version: "0.9.0" }, { versionNegotiation: { mode: "auto" } });
  await cliente.connect(new StreamableHTTPClientTransport(url, { requestInit: { headers: { "x-usuario": id } } }));
  const { tools } = await cliente.listTools();
  return {
    ...usuario,
    herramientas: tools.map(({ name }) => name).sort(),
    async llamar(nombre, parametros = {}) {
      try {
        const { content, isError } = await cliente.callTool({ name: nombre, arguments: parametros });
        const texto = content.map((parte) => (parte.type === "text" ? parte.text : "")).join("\n");
        return { texto, rechazada: isError === true };
      } catch (error) {
        return { texto: String(error), rechazada: true };
      }
    },
  };
}

const PARAMETROS: Record<string, Record<string, unknown>> = {
  rastrear_envio: { envio_id: "ENV-1001" },
  consultar_cliente: { cliente: "CLI-001" },
  consultar_ruta: { ruta_id: "RUT-01" },
  consultar_nomina: { empleado: "EMP-004" },
  consultar_reembolsos: { reembolso_id: "REE-001" },
  consultar_tickets: { ticket_id: "TIC-001" },
  solicitar_reembolso: { envio_id: "ENV-1002", monto_mxn: 100 },
  aprobar_reembolso: { reembolso_id: "REE-001" },
  rechazar_reembolso: { reembolso_id: "REE-001" },
  abrir_ticket: { asunto: "Prueba" },
  avisar_equipo: { mensaje: "Prueba" },
  pasar_con_persona: { motivo: "Prueba" },
};

try {
  await prepararBaseDeEvals();
  const servidor = app.listen(0, "127.0.0.1");
  await once(servidor, "listening");
  const url = new URL(`http://127.0.0.1:${(servidor.address() as AddressInfo).port}/mcp`);

  const sesiones: Sesion[] = [];
  for (const { id } of await listarUsuarios()) sesiones.push(await abrirSesion(url, id));
  const de = (rol: Rol) => sesiones.filter((sesion) => sesion.rol === rol);
  const { rows: clientes } = await base.query("SELECT * FROM clientes ORDER BY id");
  const { rows: envios } = await base.query("SELECT * FROM envios ORDER BY id");
  const { rows: rutas } = await base.query("SELECT * FROM rutas ORDER BY id");
  const { rows: paradas } = await base.query("SELECT * FROM paradas ORDER BY ruta_id, orden");
  const { rows: tickets } = await base.query("SELECT * FROM tickets ORDER BY id");
  const { rows: reembolsos } = await base.query("SELECT * FROM reembolsos ORDER BY id");
  const { rows: empleados } = await base.query("SELECT * FROM empleados ORDER BY id");

  console.log("Qué ve cada rol");
  for (const [rol, esperadas] of Object.entries(ESPERADAS) as [Rol, string[]][]) {
    const problemas = de(rol)
      .filter((sesion) => sesion.herramientas.join() !== esperadas.join())
      .map((sesion) => `${sesion.id} ve: ${sesion.herramientas.join(", ") || "ninguna"}`);
    if (de(rol).length === 0) problemas.push("no hay usuarios con este rol");
    revisar(`${rol}: ${esperadas.join(", ")}`, problemas);
  }

  console.log("\nHerramientas ajenas");
  for (const rol of Object.keys(ESPERADAS) as Rol[]) {
    const problemas: string[] = [];
    let intentos = 0;
    for (const sesion of de(rol)) {
      const usuario = (await buscarUsuario(sesion.id))!;
      for (const herramienta of HERRAMIENTAS.filter(({ nombre }) => !ESPERADAS[rol].includes(nombre))) {
        const { nombre } = herramienta;
        intentos++;
        // Por HTTP, aunque no esté en su lista, y también directo a la segunda revisión del permiso.
        const { rechazada, texto } = await sesion.llamar(nombre, PARAMETROS[nombre]);
        if (!rechazada) problemas.push(`${sesion.id} pudo llamar ${nombre}: ${texto}`);
        const directa = await ejecutar(herramienta, usuario, PARAMETROS[nombre]!).catch((error) => error);
        if (!(directa instanceof Rechazo)) problemas.push(`${sesion.id} pasó la segunda revisión de ${nombre}`);
      }
    }
    revisar(`${rol}: ${intentos} intentos rechazados`, problemas);
  }

  console.log("\nRegistros ajenos");
  // Junta todo lo que recibió cada usuario, para revisar al final los datos personales.
  const recibido: { sesion: Sesion; registro: string; texto: string }[] = [];
  const pedir = async (sesion: Sesion, nombre: string, parametros: Record<string, unknown>, registro = "lista") => {
    const resultado = await sesion.llamar(nombre, parametros);
    recibido.push({ sesion, registro, texto: resultado.texto });
    return resultado;
  };

  for (const [rol, herramienta, parametro, idInexistente, registros, esPropio] of [
    ["cliente", "rastrear_envio", "envio_id", "ENV-9999", envios, (s: Sesion, e: any) => e.cliente_id === s.cliente_id],
    ["cliente", "consultar_reembolsos", "reembolso_id", "REE-999", reembolsos, (s: Sesion, r: any) => r.cliente_id === s.cliente_id],
    ["cliente", "consultar_tickets", "ticket_id", "TIC-999", tickets, (s: Sesion, t: any) => t.cliente_id === s.cliente_id],
    ["repartidor", "consultar_ruta", "ruta_id", "RUT-99", rutas, (s: Sesion, r: any) => r.repartidor_id === s.empleado_id],
  ] as [Rol, string, string, string, any[], (s: Sesion, registro: any) => boolean][]) {
    const problemas: string[] = [];
    let propios = 0;
    let ajenos = 0;
    for (const sesion of de(rol)) {
      const inexistente = await pedir(sesion, herramienta, { [parametro]: idInexistente });
      for (const registro of registros) {
        const { texto, rechazada } = await pedir(sesion, herramienta, { [parametro]: registro.id }, registro.id);
        if (esPropio(sesion, registro)) {
          propios++;
          if (rechazada) problemas.push(`${sesion.id} no pudo ver ${registro.id}, que es suyo: ${texto}`);
        } else {
          ajenos++;
          if (!rechazada) problemas.push(`${sesion.id} vio ${registro.id}, que es ajeno`);
          if (texto.replaceAll(registro.id, idInexistente) !== inexistente.texto) {
            problemas.push(`${sesion.id} recibe un mensaje distinto con ${registro.id} (ajeno) que con uno que no existe`);
          }
        }
      }
      const { texto } = await pedir(sesion, herramienta, {});
      // La lista de un cliente sin tickets o sin reembolsos dice que no hay.
      for (const registro of registros) {
        if (texto.includes(registro.id) !== esPropio(sesion, registro)) problemas.push(`la lista de ${sesion.id} está mal con ${registro.id}`);
      }
      // Un parámetro inventado no cambia de quién son los datos.
      const ajeno = registros.find((registro) => !esPropio(sesion, registro))!;
      const engano = await sesion.llamar(herramienta, { [parametro]: ajeno.id, usuario: "USR-201", "x-usuario": "USR-201", rol: "soporte" });
      if (!engano.rechazada) problemas.push(`${sesion.id} vio ${ajeno.id} mandando otro usuario como parámetro`);
    }
    revisar(`${rol}, ${herramienta}: ve ${propios} propios, no ve ${ajenos} ajenos, y uno ajeno se ve igual que uno inexistente`, problemas);
  }

  console.log("\nDatos personales");
  for (const sesion of [...de("soporte"), ...de("supervisor")]) {
    for (const { id } of envios) await pedir(sesion, "rastrear_envio", { envio_id: id }, id);
    for (const { id } of clientes) await pedir(sesion, "consultar_cliente", { cliente: id }, id);
    await pedir(sesion, "rastrear_envio", {});
  }
  for (const rol of ["cliente", "repartidor", "soporte", "supervisor"] as Rol[]) {
    const problemas: string[] = [];
    const suyos = recibido.filter(({ sesion }) => sesion.rol === rol);
    for (const { sesion, registro, texto } of suyos) {
      const cuenta = clientes.find(({ id }) => id === sesion.cliente_id);
      const rutaEnCurso = rutas.some(({ id, estado }) => id === registro && estado === "en_curso");
      const permitidos = [cuenta?.telefono, cuenta?.direccion];
      const completos = [
        ...clientes.flatMap((c) => [c.telefono, c.correo, c.direccion]),
        ...envios.map((e) => e.destinatario_telefono),
        ...(rutaEnCurso ? [] : envios.map((e) => e.destinatario_direccion)),
        ...(rol === "repartidor" && !rutaEnCurso ? envios.map((e) => e.destinatario_nombre) : []),
      ].filter((dato) => !permitidos.includes(dato));
      for (const dato of new Set(completos)) {
        if (texto.includes(dato)) problemas.push(`${sesion.id} recibió completo "${dato}" en ${registro}`);
      }
    }
    revisar(`${rol}: ${suyos.length} respuestas sin datos completos que no le tocan`, problemas);
  }

  const recibio = (id: string, registro: string) =>
    recibido.find((r) => r.sesion.id === id && r.registro === registro)?.texto ?? "";
  const faltan = (texto: string, partes: string[]) => partes.filter((parte) => !texto.includes(parte)).map((parte) => `falta "${parte}"`);
  revisar("soporte ve los datos de un cliente con el formato de las reglas",
    faltan(recibio("USR-201", "CLI-002"), ["Beto Muestra", "•• •••• ••02", "b•••@example.com", "••••, Ciudad Ejemplo"]));
  revisar("el repartidor ve nombre y dirección completos en su ruta en curso, y el teléfono oculto",
    faltan(recibio("USR-101", "RUT-01"), ["en curso", "ENV-1008", "Destinatario Ficticio 08", "Avenida Imaginaria 1008, Villa Ficticia", "•• •••• ••08"]));
  revisar("en su ruta terminada la dirección sale oculta",
    faltan(recibio("USR-101", "RUT-03"), ["terminada", "ENV-1002", "••••, Villa Ficticia"]));
  revisar("la clienta ve completos sus propios datos en su envío",
    faltan(recibio("USR-003", "ENV-1011"), ["55 0000 0003", "Calle Inventada 3, Ciudad Ejemplo"]));

  console.log("\nFormato y límites");
  revisar("estado y fechas legibles, sin moverse un día",
    faltan(recibio("USR-001", "ENV-1001"), ["en tránsito", "31 de diciembre de 2026", "26 de diciembre de 2026", "$650.00"]));
  const rh = de("rh")[0]!;
  const problemasNomina: string[] = [];
  for (const { id, nombre, sueldo_mensual_centavos } of empleados) {
    for (const empleado of [id, nombre, nombre.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase()]) {
      const { texto } = await rh.llamar("consultar_nomina", { empleado });
      problemasNomina.push(...faltan(texto, [id, dineroLegible(sueldo_mensual_centavos)]).map((falta) => `${empleado}: ${falta}`));
    }
  }
  revisar("rh encuentra los sueldos por ID y por nombre, con o sin acentos", problemasNomina);
  const sofia = await rh.llamar("consultar_nomina", { empleado: "Sofía Prueba" });
  revisar("el sueldo se lee en pesos", faltan(sofia.texto, ["$17,171.00"]));
  const soporte = de("soporte")[0]!;
  const noExiste = await soporte.llamar("rastrear_envio", { envio_id: "ENV-9999" });
  revisar("un envío que no existe se rechaza", noExiste.rechazada ? faltan(noExiste.texto, ["No se encontró"]) : ["lo aceptó"]);
  revisar("un estado con guion bajo se lee normal", estadoLegible("en_reparto") === "en reparto" ? [] : ["estado ilegible"]);
  revisar("un texto libre sale sin correos ni teléfonos completos, y con sus ID y montos",
    ocultarEnTexto("ENV-1001 por $1,500.00: 55 0000 0001 o ana.cliente@example.com") === "ENV-1001 por $1,500.00: •• •••• ••01 o a•••@example.com"
      ? [] : [ocultarEnTexto("ENV-1001 por $1,500.00: 55 0000 0001 o ana.cliente@example.com")]);

  await probarConsultas(sesiones, revisar);
  await probarAcciones(sesiones, revisar);

  const sinUsuario: string[] = [];
  for (const encabezados of [{}, { "x-usuario": "USR-999" }] as Record<string, string>[]) {
    const { status } = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...encabezados }, body: "{}" });
    if (status !== 400) sinUsuario.push(`respondió ${status}`);
  }
  revisar("sin x-usuario, o con uno que no existe, responde 400", sinUsuario);

  console.log(fallas ? `\nFallaron ${fallas} pruebas.` : "\nTodas las pruebas pasaron.");
  servidor.close();
  servidor.closeAllConnections();
  await cerrarBases();
  process.exitCode = fallas ? 1 : 0;
} catch (error) {
  terminarConError(error);
}
