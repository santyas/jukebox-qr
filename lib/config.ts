import "server-only"

import { z } from "zod"

/** Compartido con el login: una contraseña aceptada acá siempre se puede tipear allá. */
export const ADMIN_SECRET_MAX_LENGTH = 256

const intFromEnv = (fallback: number, min = 1) =>
  z.coerce.number().int().min(min).default(fallback)

const schema = z.object({
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET debe tener al menos 32 caracteres"),
  ADMIN_SECRET: z
    .string()
    .min(12, "ADMIN_SECRET debe tener al menos 12 caracteres")
    .max(
      ADMIN_SECRET_MAX_LENGTH,
      `ADMIN_SECRET puede tener hasta ${ADMIN_SECRET_MAX_LENGTH} caracteres`
    ),
  SPOTIFY_CLIENT_ID: z.string().min(1),
  SPOTIFY_CLIENT_SECRET: z.string().min(1),
  SPOTIFY_REDIRECT_URI: z.url(),
  GUEST_SESSION_MINUTES: intFromEnv(15),
  MAX_CHANGES_PER_SESSION: intFromEnv(20),
  CHANGE_COOLDOWN_SECONDS: intFromEnv(3, 0),
  PIN_MAX_FAILURES_PER_IP: intFromEnv(5),
  PIN_FAILURE_WINDOW_MINUTES: intFromEnv(10),
  GLOBAL_LOCKOUT_THRESHOLD: intFromEnv(30),
})

export type AppConfig = z.infer<typeof schema>

let cached: AppConfig | undefined

/** Lee y valida las variables de entorno una sola vez por instancia. */
export function getConfig(): AppConfig {
  if (!cached) {
    const parsed = schema.safeParse(process.env)
    if (!parsed.success) {
      const issues = parsed.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")
      throw new Error(`Configuración inválida: ${issues}`)
    }
    cached = parsed.data
  }
  return cached
}

/** Solo para tests. */
export function resetConfigForTests() {
  cached = undefined
}
