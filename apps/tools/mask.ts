// Oculta datos personales según la sección 5 de docs/reglas.md.

// "55 0000 1008" -> "•• •••• ••08"
export const maskPhone = (phone: string) => phone.replace(/\d(?=(?:\D*\d){2})/g, "•");

// "beto.cliente@example.com" -> "b•••@example.com"
export const maskEmail = (email: string) => email.replace(/^(.).*@/, "$1•••@");

// Oculta los correos y teléfonos que alguien haya escrito dentro de un texto libre, como el asunto de un ticket.
export const maskInText = (text: string) =>
  text
    .replace(/[\p{L}\p{N}._%+-]+@/gu, maskEmail)
    .replace(/(?<![\p{L}\p{N}-])\d(?:[ .-]?\d){9}(?!\d)/gu, maskPhone);

// "Avenida Imaginaria 1008, Villa Ficticia" -> "••••, Villa Ficticia"
export function maskAddress(address: string): string {
  const comma = address.lastIndexOf(",");
  return comma === -1 ? "••••" : `••••${address.slice(comma)}`;
}
