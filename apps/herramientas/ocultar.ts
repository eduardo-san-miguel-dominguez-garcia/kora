// Oculta datos personales según la sección 5 de docs/reglas.md.

// "55 0000 1008" -> "•• •••• ••08"
export const ocultarTelefono = (telefono: string) => telefono.replace(/\d(?=(?:\D*\d){2})/g, "•");

// "beto.cliente@example.com" -> "b•••@example.com"
export const ocultarCorreo = (correo: string) => correo.replace(/^(.).*@/, "$1•••@");

// Oculta los correos y teléfonos que alguien haya escrito dentro de un texto libre, como el asunto de un ticket.
export const ocultarEnTexto = (texto: string) =>
  texto
    .replace(/[\p{L}\p{N}._%+-]+@/gu, ocultarCorreo)
    .replace(/(?<![\p{L}\p{N}-])\d(?:[ .-]?\d){9}(?!\d)/gu, ocultarTelefono);

// "Avenida Imaginaria 1008, Villa Ficticia" -> "••••, Villa Ficticia"
export function ocultarDireccion(direccion: string): string {
  const coma = direccion.lastIndexOf(",");
  return coma === -1 ? "••••" : `••••${direccion.slice(coma)}`;
}
