import "server-only"

const MAX_MESSAGE = 300

/**
 * Mensaje de error apto para logs. El SDK de Upstash agrega el comando entero
 * al mensaje (`…, command was: ["set","jukebox:pin","123"]`), con valores como
 * el PIN o los tokens de Spotify: se corta ahí. Tampoco se loguea el objeto ni
 * su `cause`, que pueden traer el cuerpo de una respuesta.
 */
export function safeErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) return String(error).slice(0, MAX_MESSAGE)
  const code =
    "code" in error && typeof error.code === "string" ? ` [${error.code}]` : ""
  const message = error.message.split(", command was:")[0] ?? ""
  return `${error.name}${code}: ${message}`.slice(0, MAX_MESSAGE)
}

export function logError(context: string, error: unknown): void {
  console.error(`[jukebox] ${context}: ${safeErrorMessage(error)}`)
}

export function logWarning(context: string, error: unknown): void {
  console.warn(`[jukebox] ${context}: ${safeErrorMessage(error)}`)
}
