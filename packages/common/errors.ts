// Algunos errores de conexión llegan sin mensaje; en ese caso se usa su código.
export function errorText(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = (error as NodeJS.ErrnoException).code;
  return error.message || code || error.name;
}

export function exitWithError(error: unknown): never {
  console.error(`Error: ${errorText(error)}`);
  process.exit(1);
}
