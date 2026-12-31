// Las respuestas que se pueden reutilizar. Solo se usan y se guardan en el primer mensaje de una conversación.
import { base } from "@kora/base-de-datos/conexion";
import type { Usuario } from "@kora/base-de-datos/usuarios";
import { config } from "@kora/comun/configuracion";
import { huella } from "@kora/comun/huella";
import { esPublico, PERMISOS, type Rol } from "@kora/permisos";
import type { ResultadoDelAgente } from "../agente/agente.ts";
import { idsSinRespaldo } from "../agente/identificadores.ts";
import { hoy, prompt } from "../agente/prompt.ts";
import { huellaDeLaBusqueda } from "../conocimiento/busqueda.ts";
import { leerPuntosCargados } from "../conocimiento/leer-documentos.ts";
import { huellaDeLosGuardrails } from "../guardrails/revision.ts";
import { huellaDelRouter } from "./huella.ts";
import { normalizar } from "./normalizar.ts";

export type RespuestaGuardada = { respuesta: string; citas: NonNullable<ResultadoDelAgente["citas"]> };

// Dos mensajes comparten respuesta solo si coincide todo esto. Los documentos se leen de la base, que es lo que recibe Kora:
// si se cargan otros con el agente encendido, la clave cambia.
export async function claveDeCache(rol: Rol, mensaje: string): Promise<string> {
  return huella(
    JSON.stringify([
      normalizar(mensaje),
      rol,
      hoy(),
      config.LLM_PROVIDER,
      config.LLM_BASE_URL,
      config.LLM_MODEL,
      config.LLM_REASONING,
      config.LLM_TEMPERATURE,
      prompt.version,
      prompt.huella,
      huellaDeLaBusqueda(await leerPuntosCargados()),
      PERMISOS,
      huellaDeLosGuardrails(),
      huellaDelRouter(),
    ]),
  );
}

export async function leerDeCache(clave: string): Promise<RespuestaGuardada | null> {
  const { rows } = await base.query<RespuestaGuardada>("SELECT respuesta, citas FROM cache WHERE clave = $1", [clave]);
  return rows[0] ?? null;
}

// Si dos personas preguntan lo mismo a la vez, se queda la primera respuesta.
export async function guardarEnCache(clave: string, { respuesta, citas }: RespuestaGuardada): Promise<void> {
  await base.query("INSERT INTO cache (clave, respuesta, citas) VALUES ($1, $2, $3) ON CONFLICT (clave) DO NOTHING", [clave, respuesta, JSON.stringify(citas)]);
}

// Devuelve lo que se puede guardar, o null si algo de la respuesta no debe compartirse. Ante la duda, null.
export function loCompartible(resultado: ResultadoDelAgente, { nombre }: Pick<Usuario, "nombre">): RespuestaGuardada | null {
  const { error, ataqueEnMensaje, llamadas, correccion, secciones, citas, respuesta } = resultado;
  if (error !== null || ataqueEnMensaje !== false || llamadas.length > 0 || correccion) return null;
  if (!respuesta || !secciones || !citas || citas.citadas.length === 0 || citas.invalidas.length > 0) return null;
  if (!secciones.every(({ documento }) => esPublico(documento))) return null;
  return tieneDatosPersonales(respuesta, nombre) ? null : { respuesta, citas };
}

const ID_DE_REGISTRO = /(?<![\p{L}\p{N}])(?:ENV|CLI|TIC|REE|RUT|EMP|USR|COR)[\s\-\u2010-\u2015\u2212]?\d/iu;
// Siete dígitos o más, aunque vengan separados. También atrapa una fecha como 2026-12-31: ante la duda, no se guarda.
const TELEFONO = /\d(?:[\s.()\-\u2010-\u2015]{0,2}\d){6,}/u;

export const tieneDatosPersonales = (texto: string, nombre: string) =>
  /[@•]/.test(texto) || ID_DE_REGISTRO.test(texto) || idsSinRespaldo(texto, []).length > 0 || TELEFONO.test(texto) || mencionaA(nombre, texto);

// El nombre de pila cuenta siempre. Un apellido, solo con mayúscula: "Ejemplo" es de Ana Ejemplo, pero "por ejemplo" no.
function mencionaA(nombre: string, texto: string): boolean {
  const sinAcentos = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "");
  const palabras: string[] = sinAcentos(texto).match(/[\p{L}\p{N}]+/gu) ?? [];
  const [pila = "", ...apellidos] = sinAcentos(nombre).split(/\s+/);
  return (
    palabras.some((palabra) => palabra.toLowerCase() === pila.toLowerCase()) ||
    apellidos.some((apellido) => palabras.some((palabra) => palabra === apellido || palabra === apellido.toUpperCase()))
  );
}
