import { z } from "zod"

import { isValidAdminSecret, setAdminCookie } from "@/lib/auth"
import { ADMIN_SECRET_MAX_LENGTH } from "@/lib/config"
import {
  clientIp,
  errorJson,
  handleUnexpected,
  json,
  readJson,
} from "@/lib/http"
import {
  clearFailures,
  getFailureCount,
  registerFailure,
  secondsUntilReset,
} from "@/lib/rate-limit"
import { KEYS } from "@/lib/redis"

const MAX_FAILURES = 5
const WINDOW_SECONDS = 15 * 60

const bodySchema = z.object({
  secret: z.string().min(1).max(ADMIN_SECRET_MAX_LENGTH),
})

export async function POST(request: Request) {
  const raw = await readJson<{ secret?: unknown }>(request)
  const body = bodySchema.safeParse(raw)
  if (!body.success) {
    const empty = typeof raw?.secret !== "string" || raw.secret.length === 0
    return empty
      ? errorJson(400, "Falta la contraseña")
      : errorJson(401, "Contraseña incorrecta")
  }

  try {
    const key = KEYS.adminFailuresIp(clientIp(request))
    const tooMany = async () =>
      errorJson(429, "Demasiados intentos, esperá unos minutos", {
        retryAfter: await secondsUntilReset(key),
      })
    if ((await getFailureCount(key)) >= MAX_FAILURES) return tooMany()

    // El intento reserva su lugar antes de comparar: con pedidos simultáneos,
    // una IP no prueba más contraseñas que su límite. Si acierta, se libera.
    const attempt = await registerFailure(key, WINDOW_SECONDS)
    if (attempt > MAX_FAILURES) return tooMany()
    if (!isValidAdminSecret(body.data.secret)) {
      return errorJson(401, "Contraseña incorrecta")
    }
    await clearFailures(key)
    await setAdminCookie()
    return json({ ok: true })
  } catch (error) {
    return handleUnexpected(error)
  }
}
