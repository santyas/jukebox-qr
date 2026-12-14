import { z } from "zod"

import { isValidAdminSecret, setAdminCookie } from "@/lib/auth"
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

const bodySchema = z.object({ secret: z.string().min(1).max(256) })

export async function POST(request: Request) {
  const body = bodySchema.safeParse(await readJson(request))
  if (!body.success) return errorJson(400, "Falta la contraseña")

  try {
    const key = KEYS.adminFailuresIp(clientIp(request))
    if ((await getFailureCount(key)) >= MAX_FAILURES) {
      const retryAfter = await secondsUntilReset(key)
      return errorJson(429, "Demasiados intentos, esperá unos minutos", {
        retryAfter,
      })
    }
    if (!isValidAdminSecret(body.data.secret)) {
      await registerFailure(key, WINDOW_SECONDS)
      return errorJson(401, "Contraseña incorrecta")
    }
    await clearFailures(key)
    await setAdminCookie()
    return json({ ok: true })
  } catch (error) {
    return handleUnexpected(error)
  }
}
