type Env = { VERCEL_ENV?: string; NODE_ENV?: string }

/**
 * Prefijo de las claves de Redis según el entorno. Preview y desarrollo
 * comparten la base de Upstash con producción (el plan gratis da una sola),
 * así que escriben en su propio espacio de claves.
 *
 * Producción no lleva prefijo: son las claves de siempre. Ante la duda (sin
 * VERCEL_ENV, por ejemplo con `next start`), se decide por NODE_ENV, y un
 * entorno desconocido de Vercel va a "preview:", nunca a producción.
 */
export function keyPrefix(env: Env = process.env): string {
  switch (env.VERCEL_ENV) {
    case "production":
      return ""
    case "development":
      return "dev:"
    case undefined:
    case "":
      return env.NODE_ENV === "production" ? "" : "dev:"
    default:
      return "preview:"
  }
}
