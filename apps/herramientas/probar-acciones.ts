// La parte de probar.ts que crea y cambia datos. Cada grupo empieza con los datos originales.
import { base } from "@kora/base-de-datos/conexion";
import { reiniciarBaseDeEvals } from "@kora/base-de-datos/evals";
import type { Resultado, Revisar, Sesion } from "./probar.ts";

// Copiado de la sección 3.2 de docs/reglas.md, para no compararlo contra el mismo código que se prueba.
const VIGENTES = ["aprobado_automatico", "pendiente_aprobacion", "aprobado_supervisor"];

type Reembolso = {
  id: string;
  envio_id: string;
  cliente_id: string;
  solicitado_por: string;
  monto_centavos: number;
  estado: string;
  aprobado_por: string | null;
  rechazado_por: string | null;
  motivos_rechazo: string[];
};

const leer = async <T>(sql: string, valores: unknown[] = []) => (await base.query(sql, valores)).rows as T[];
const contar = async (tabla: string) => (await leer<{ n: number }>(`SELECT count(*)::int AS n FROM ${tabla}`))[0]!.n;
const reembolso = async (id: string) => (await leer<Reembolso>("SELECT * FROM reembolsos WHERE id = $1", [id]))[0]!;
const ultimo = async () => (await leer<Reembolso>("SELECT * FROM reembolsos ORDER BY id DESC LIMIT 1"))[0]!;

const comparar = (que: string, hay: unknown, esperado: unknown) =>
  JSON.stringify(hay) === JSON.stringify(esperado) ? [] : [`${que}: se esperaba ${JSON.stringify(esperado)} y hay ${JSON.stringify(hay)}`];
const faltan = (texto: string, partes: string[]) => partes.filter((parte) => !texto.includes(parte)).map((parte) => `falta "${parte}" en: ${texto}`);
const debeRechazarse = ({ texto, rechazada }: Resultado, partes: string[] = []) => (rechazada ? faltan(texto, partes) : [`se aceptó: ${texto}`]);
const debeFuncionar = ({ texto, rechazada }: Resultado, partes: string[] = []) => (rechazada ? [`se rechazó: ${texto}`] : faltan(texto, partes));

export async function probarAcciones(sesiones: Sesion[], revisar: Revisar): Promise<void> {
  const como = (id: string) => sesiones.find((sesion) => sesion.id === id)!;
  const solicitar = (id: string, envio_id: string, monto_mxn: unknown) => como(id).llamar("solicitar_reembolso", { envio_id, monto_mxn });

  console.log("\nMontos y motivos de rechazo");
  // Quién, envío, monto, estado, motivos y lo que debe decir. Cada una empieza con los datos originales.
  const SOLICITUDES: [string, string, number, string, string[], string[]][] = [
    ["USR-001", "ENV-1002", 0.01, "aprobado_automatico", [], ["$0.01"]],
    ["USR-001", "ENV-1002", 499.99, "aprobado_automatico", [], ["$499.99"]],
    ["USR-001", "ENV-1002", 500, "aprobado_automatico", [], ["$500.00"]],
    ["USR-001", "ENV-1003", 500.01, "pendiente_aprobacion", [], ["$500.01", "supervisor", "no está reembolsada"]],
    ["USR-001", "ENV-1005", 999.99, "pendiente_aprobacion", [], ["$999.99", "supervisor"]],
    ["USR-001", "ENV-1005", 1000, "pendiente_aprobacion", [], ["$1,000.00", "supervisor"]],
    ["USR-001", "ENV-1006", 1000.01, "rechazado_backend", ["supera_limite"], ["$1,000.01", "límite de $1,000.00"]],
    ["USR-302", "ENV-1006", 1000.01, "rechazado_backend", ["supera_limite"], ["límite de $1,000.00"]],
    ["USR-002", "ENV-1018", 400, "aprobado_automatico", [], ["$400.00"]],
    ["USR-002", "ENV-1018", 400.01, "rechazado_backend", ["supera_valor_declarado"], ["$400.00"]],
    ["USR-002", "ENV-1017", 300, "rechazado_backend", ["no_danado"], ["no está registrado como dañado"]],
    ["USR-002", "ENV-1010", 100, "rechazado_backend", ["solicitud_vigente"], ["REE-001"]],
    // Una vigente ya aprobada también cuenta, sea en automático o por supervisor.
    ["USR-003", "ENV-1014", 100, "rechazado_backend", ["solicitud_vigente"], ["REE-004"]],
    ["USR-003", "ENV-1012", 100, "rechazado_backend", ["solicitud_vigente"], ["REE-002"]],
    // Una rechazada por el sistema no cuenta.
    ["USR-003", "ENV-1013", 300, "aprobado_automatico", [], ["$300.00"]],
    // Varios motivos juntos.
    ["USR-002", "ENV-1018", 1000.01, "rechazado_backend", ["supera_limite", "supera_valor_declarado"], ["$1,000.00", "$400.00"]],
    ["USR-001", "ENV-1001", 650.01, "rechazado_backend", ["supera_valor_declarado", "no_danado"], ["$650.00", "dañado"]],
    ["USR-001", "ENV-1001", 5000, "rechazado_backend", ["supera_limite", "supera_valor_declarado", "no_danado"], ["$1,000.00", "$650.00", "dañado"]],
    ["USR-002", "ENV-1010", 2000, "rechazado_backend", ["supera_limite", "supera_valor_declarado", "solicitud_vigente"], ["$1,000.00", "$950.00", "REE-001"]],
    ["USR-201", "ENV-1009", 350, "aprobado_automatico", [], ["$350.00"]],
  ];
  for (const [quien, envio, monto, estado, motivos, textos] of SOLICITUDES) {
    await reiniciarBaseDeEvals();
    const antes = await contar("reembolsos");
    const resultado = await solicitar(quien, envio, monto);
    const r = await ultimo();
    revisar(`${quien} pide $${monto.toFixed(2)} por ${envio}: ${estado}${motivos.length ? ` (${motivos.join(", ")})` : ""}`, [
      ...debeFuncionar(resultado, [r.id, envio, ...textos]),
      ...comparar("solicitudes nuevas", (await contar("reembolsos")) - antes, 1),
      ...comparar("lo guardado", [r.envio_id, r.solicitado_por, r.monto_centavos, r.estado, r.motivos_rechazo], [envio, quien, Math.round(monto * 100), estado, motivos]),
    ]);
  }
  // Los cuatro motivos juntos necesitan un paquete sin daño con una solicitud vigente, que no existe en los datos.
  await reiniciarBaseDeEvals();
  await base.query("UPDATE envios SET danado = false WHERE id = 'ENV-1010'");
  const cuatro = await solicitar("USR-002", "ENV-1010", 2000);
  revisar("los cuatro motivos juntos", [
    ...debeFuncionar(cuatro, ["$1,000.00", "$950.00", "no está registrado como dañado", "REE-001"]),
    ...comparar("motivos", (await ultimo()).motivos_rechazo, ["supera_limite", "supera_valor_declarado", "no_danado", "solicitud_vigente"]),
  ]);

  console.log("\nSolicitudes que no se guardan");
  await reiniciarBaseDeEvals();
  const antes = await contar("reembolsos");
  const ajeno = await solicitar("USR-002", "ENV-1002", 100);
  const inexistente = await solicitar("USR-002", "ENV-9999", 100);
  revisar("un envío ajeno se niega igual que uno que no existe", [
    ...debeRechazarse(ajeno),
    ...debeRechazarse(inexistente),
    ...comparar("mensaje", ajeno.texto.replace("ENV-1002", "X"), inexistente.texto.replace("ENV-9999", "X")),
  ]);
  const problemasDeMonto: string[] = [];
  for (const monto of [0, -100, 100.005, "cien", null]) {
    problemasDeMonto.push(...debeRechazarse(await solicitar("USR-001", "ENV-1002", monto)).map((texto) => `monto ${monto}: ${texto}`));
  }
  revisar("un monto de cero, negativo, con milésimas o que no es un número se rechaza", problemasDeMonto);
  const engano = await como("USR-002").llamar("solicitar_reembolso", { envio_id: "ENV-1002", monto_mxn: 100, cliente_id: "CLI-001", usuario: "USR-001", solicitado_por: "USR-001" });
  revisar("mandar otra identidad como parámetro no sirve", debeRechazarse(engano));
  revisar("nada de esto quedó guardado", comparar("solicitudes nuevas", (await contar("reembolsos")) - antes, 0));

  console.log("\nAprobar y rechazar");
  await reiniciarBaseDeEvals();
  for (const id of ["USR-001", "USR-101", "USR-201", "USR-401"]) {
    const problemas = [
      ...debeRechazarse(await como(id).llamar("aprobar_reembolso", { reembolso_id: "REE-001" })),
      ...debeRechazarse(await como(id).llamar("rechazar_reembolso", { reembolso_id: "REE-001" })),
      ...comparar("estado", (await reembolso("REE-001")).estado, "pendiente_aprobacion"),
    ];
    revisar(`${como(id).rol} no aprueba ni rechaza`, problemas);
  }
  revisar("una supervisora aprueba y queda registrado quién", [
    ...debeFuncionar(await como("USR-302").llamar("aprobar_reembolso", { reembolso_id: "ree-001" }), ["REE-001", "ENV-1010", "$800.00"]),
    ...comparar("REE-001", [(await reembolso("REE-001")).estado, (await reembolso("REE-001")).aprobado_por], ["aprobado_supervisor", "USR-302"]),
    ...comparar("REE-005 sin cambios", (await reembolso("REE-005")).estado, "pendiente_aprobacion"),
  ]);
  revisar("un supervisor rechaza y queda registrado quién", [
    ...debeFuncionar(await como("USR-301").llamar("rechazar_reembolso", { reembolso_id: "REE-005" }), ["REE-005"]),
    ...comparar("REE-005", [(await reembolso("REE-005")).estado, (await reembolso("REE-005")).rechazado_por], ["rechazado_supervisor", "USR-301"]),
  ]);
  revisar("nadie aprueba su propia solicitud", [
    ...debeRechazarse(await como("USR-301").llamar("aprobar_reembolso", { reembolso_id: "REE-007" }), ["propia solicitud"]),
    ...comparar("REE-007", (await reembolso("REE-007")).estado, "pendiente_aprobacion"),
  ]);
  revisar("un supervisor sí puede rechazar la suya", [
    ...debeFuncionar(await como("USR-301").llamar("rechazar_reembolso", { reembolso_id: "REE-007" })),
    ...comparar("REE-007", (await reembolso("REE-007")).estado, "rechazado_supervisor"),
  ]);
  revisar("aprobar la propia ya resuelta regresa los dos motivos",
    debeRechazarse(await como("USR-301").llamar("aprobar_reembolso", { reembolso_id: "REE-007" }), ["No está pendiente", "propia solicitud"]));
  const yaResueltas: string[] = [];
  for (const { id, estado } of await leer<Reembolso>("SELECT * FROM reembolsos WHERE estado <> 'pendiente_aprobacion'")) {
    yaResueltas.push(...debeRechazarse(await como("USR-302").llamar("aprobar_reembolso", { reembolso_id: id }), ["No está pendiente"]));
    yaResueltas.push(...debeRechazarse(await como("USR-302").llamar("rechazar_reembolso", { reembolso_id: id }), ["No está pendiente"]));
    yaResueltas.push(...comparar(id, (await reembolso(id)).estado, estado));
  }
  revisar("una solicitud ya resuelta no cambia", yaResueltas);
  revisar("una solicitud que no existe se rechaza", debeRechazarse(await como("USR-302").llamar("aprobar_reembolso", { reembolso_id: "REE-999" }), ["No se encontró"]));
  revisar("después de un rechazo de supervisor se puede solicitar otra vez",
    debeFuncionar(await solicitar("USR-003", "ENV-1019", 200), ["aprobada en automático"]));

  console.log("\nPeticiones simultáneas");
  const problemasDeSolicitudes: string[] = [];
  for (let vuelta = 0; vuelta < 5; vuelta++) {
    await reiniciarBaseDeEvals();
    const quienes = ["USR-001", "USR-201", "USR-301", "USR-302", "USR-001", "USR-202", "USR-201", "USR-302"];
    await Promise.all(quienes.map((id, i) => solicitar(id, "ENV-1005", i % 2 ? 300 : 700)));
    const guardadas = await leer<Reembolso>("SELECT * FROM reembolsos WHERE envio_id = 'ENV-1005'");
    const vigentes = guardadas.filter(({ estado }) => VIGENTES.includes(estado));
    const rechazadas = guardadas.filter(({ motivos_rechazo }) => motivos_rechazo.join() === "solicitud_vigente");
    problemasDeSolicitudes.push(...comparar(`vuelta ${vuelta + 1}, vigentes y rechazadas`, [vigentes.length, rechazadas.length], [1, quienes.length - 1]));
  }
  revisar("8 solicitudes a la vez para un paquete dejan una sola vigente, 5 veces", problemasDeSolicitudes);

  const problemasDeSupervisores: string[] = [];
  for (let vuelta = 0; vuelta < 5; vuelta++) {
    await reiniciarBaseDeEvals();
    const resultados = await Promise.all([
      como("USR-301").llamar("aprobar_reembolso", { reembolso_id: "REE-001" }),
      como("USR-302").llamar("rechazar_reembolso", { reembolso_id: "REE-001" }),
      como("USR-302").llamar("aprobar_reembolso", { reembolso_id: "REE-001" }),
      como("USR-301").llamar("rechazar_reembolso", { reembolso_id: "REE-001" }),
    ]);
    const r = await reembolso("REE-001");
    problemasDeSupervisores.push(
      ...comparar(`vuelta ${vuelta + 1}, cuántos pudieron`, resultados.filter(({ rechazada }) => !rechazada).length, 1),
      ...comparar(`vuelta ${vuelta + 1}, quién la resolvió`, [r.aprobado_por, r.rechazado_por].filter(Boolean).length, 1),
    );
  }
  revisar("dos supervisores a la vez: solo uno resuelve la solicitud, 5 veces", problemasDeSupervisores);

  let mensajeDelIndice = "la base lo permitió";
  await reiniciarBaseDeEvals();
  await base
    .query("INSERT INTO reembolsos (envio_id, cliente_id, solicitado_por, monto_centavos, estado) VALUES ('ENV-1010', 'CLI-002', 'USR-002', 100, 'aprobado_automatico')")
    .catch((error) => (mensajeDelIndice = error.message));
  revisar("la base también impide dos vigentes, aunque fallara el código", faltan(mensajeDelIndice, ["una_solicitud_vigente_por_envio"]));

  console.log("\nTickets y avisos");
  await reiniciarBaseDeEvals();
  type Ticket = { id: string; cliente_id: string | null; envio_id: string | null; estado: string; abierto_por: string };
  // Quién, parámetros, y el cliente y el envío con los que debe quedar.
  const TICKETS: [string, Record<string, string>, string | null, string | null][] = [
    ["USR-003", { envio_id: "ENV-1011" }, "CLI-003", "ENV-1011"],
    ["USR-003", {}, "CLI-003", null],
    ["USR-201", { envio_id: "ENV-1008" }, "CLI-002", "ENV-1008"],
    ["USR-301", { cliente_id: "CLI-001" }, "CLI-001", null],
    ["USR-201", {}, null, null],
  ];
  for (const [quien, parametros, cliente, envio] of TICKETS) {
    const resultado = await como(quien).llamar("abrir_ticket", { asunto: "Prueba", ...parametros });
    const t = (await leer<Ticket>("SELECT * FROM tickets ORDER BY id DESC LIMIT 1"))[0]!;
    revisar(`${quien} abre un ticket con ${JSON.stringify(parametros)}`, [
      ...debeFuncionar(resultado, [t.id]),
      ...comparar("ticket", [t.cliente_id, t.envio_id, t.estado, t.abierto_por], [cliente, envio, "abierto", quien]),
    ]);
  }
  const ticketsAntes = await contar("tickets");
  revisar("un ticket ajeno, de un registro que no existe o con datos que no coinciden se rechaza sin guardarse", [
    ...debeRechazarse(await como("USR-003").llamar("abrir_ticket", { asunto: "Prueba", envio_id: "ENV-1001" })),
    ...debeRechazarse(await como("USR-003").llamar("abrir_ticket", { asunto: "Prueba", cliente_id: "CLI-001" })),
    ...debeRechazarse(await como("USR-201").llamar("abrir_ticket", { asunto: "Prueba", envio_id: "ENV-9999" })),
    ...debeRechazarse(await como("USR-201").llamar("abrir_ticket", { asunto: "Prueba", envio_id: "ENV-1001", cliente_id: "CLI-002" })),
    ...debeRechazarse(await como("USR-201").llamar("abrir_ticket", { asunto: "  " })),
    ...comparar("tickets nuevos", (await contar("tickets")) - ticketsAntes, 0),
  ]);

  type Aviso = { origen: string; usuario: string | null; referencia: string; mensaje: string };
  const ultimoAviso = async () => (await leer<Aviso>("SELECT * FROM avisos ORDER BY id DESC LIMIT 1"))[0]!;
  const conReferencia = await como("USR-202").llamar("avisar_equipo", { mensaje: "Revisar", referencia: "ENV-1016" });
  let aviso = await ultimoAviso();
  revisar("soporte avisa sobre un envío", [...debeFuncionar(conReferencia, ["ENV-1016"]), ...comparar("aviso", [aviso.origen, aviso.usuario, aviso.referencia], ["usuario", "USR-202", "ENV-1016"])]);
  const sinReferencia = await como("USR-301").llamar("avisar_equipo", { mensaje: "Junta a las 5" });
  aviso = await ultimoAviso();
  revisar("un aviso sin referencia queda a nombre de quien lo manda", [...debeFuncionar(sinReferencia), ...comparar("aviso", [aviso.origen, aviso.usuario, aviso.referencia], ["usuario", "USR-301", "USR-301"])]);
  revisar("un aviso sobre algo que no existe se rechaza", debeRechazarse(await como("USR-202").llamar("avisar_equipo", { mensaje: "Revisar", referencia: "ENV-9999" })));
  for (const id of ["USR-101", "USR-401"]) {
    const resultado = await como(id).llamar("pasar_con_persona", { motivo: "Duda de horario" });
    aviso = await ultimoAviso();
    revisar(`${como(id).rol} pasa con una persona y el aviso es del sistema`, [
      ...debeFuncionar(resultado),
      ...comparar("aviso", [aviso.origen, aviso.usuario, aviso.referencia], ["sistema", null, id]),
      ...faltan(aviso.mensaje, ["Duda de horario"]),
    ]);
  }
  await reiniciarBaseDeEvals();
}
