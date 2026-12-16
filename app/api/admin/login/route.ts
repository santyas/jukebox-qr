import { z } from "zod"

import { isValidAdminSecret, setAdminCookie } from "@/lib/auth"
import { ADMIN_SECRET_MAX_LENGTH } from "@/lib/config"
import { logWarning } from "@/lib/log"
import {
  clientIp,
  errorJson,
  handleUnexpected,
  json,
  readJson,
} from "@/lib/http"
import {
  reserveAttempt,
  secondsUntilReset,
  settleAttempt,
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
    // El intento reserva su lugar antes de comparar: con pedidos simultáneos,
    // una IP no prueba más contraseñas que su límite. Si acierta, se limpia.
    const reservation = await reserveAttempt(key, MAX_FAILURES)
    if (reservation.status === "limited") return tooMany()
    if (reservation.status === "busy") {
      return errorJson(503, "Hay otro intento en curso, probá de nuevo", {
        reason: "busy",
        retryAfter: 2,
      })
    }
    if (!isValidAdminSecret(body.data.secret)) {
      const settled = await settleAttempt(
        key,
        reservation.id,
        "fail",
        WINDOW_SECONDS
      )
      // Si el fallo no quedó registrado, no se informa el resultado.
      if (!settled.applied) {
        return errorJson(503, "Probá de nuevo en unos segundos", {
          reason: "busy",
          retryAfter: 2,
        })
      }
      return errorJson(401, "Contraseña incorrecta")
    }
    // Si falla limpiar, la reserva vence sola: el login correcto sigue.
    await settleAttempt(key, reservation.id, "ok", WINDOW_SECONDS).catch(
      (error: unknown) => logWarning("Cerrar la reserva del login", error)
    )
    await setAdminCookie()
    return json({ ok: true })
  } catch (error) {
    return handleUnexpected(error)
  }
}
