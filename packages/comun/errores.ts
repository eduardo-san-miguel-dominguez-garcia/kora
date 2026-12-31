// Algunos errores de conexión llegan sin mensaje; en ese caso se usa su código.
export function textoDeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const codigo = (error as NodeJS.ErrnoException).code;
  return error.message || codigo || error.name;
}

export function terminarConError(error: unknown): never {
  console.error(`Error: ${textoDeError(error)}`);
  process.exit(1);
}
