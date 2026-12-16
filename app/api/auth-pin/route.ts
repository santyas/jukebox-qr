import { z } from "zod"

import { setGuestCookie } from "@/lib/auth"
import {
  clientIp,
  errorJson,
  handleUnexpected,
  json,
  readJson,
} from "@/lib/http"
import { attemptPin, getGuestStatus } from "@/lib/jukebox"

const bodySchema = z.object({ pin: z.string().regex(/^\d{3}$/) })

export async function POST(request: Request) {
  const body = bodySchema.safeParse(await readJson(request))
  if (!body.success) {
    return errorJson(400, "El PIN tiene que tener 3 números", {
      reason: "invalid",
    })
  }

  try {
    const result = await attemptPin(clientIp(request), body.data.pin)
    if (result.ok) {
      await setGuestCookie(result.sessionId)
      return json({ ok: true, status: await getGuestStatus(result.sessionId) })
    }

    switch (result.reason) {
      case "wrong_pin":
        return errorJson(401, "PIN incorrecto", {
          reason: result.reason,
          attemptsLeft: result.attemptsLeft,
        })
      case "rate_limited": {
        const response = errorJson(429, "Demasiados intentos", {
          reason: result.reason,
          retryAfter: result.retryAfter,
        })
        response.headers.set("Retry-After", String(result.retryAfter))
        return response
      }
      case "disabled":
        return errorJson(503, "El jukebox está apagado", {
          reason: result.reason,
        })
      case "busy": {
        // Hay otros intentos de esta IP en curso: no es un bloqueo.
        const response = errorJson(503, "Hay otros intentos en curso", {
          reason: result.reason,
          retryAfter: 2,
        })
        response.headers.set("Retry-After", "2")
        return response
      }
      case "locked":
      case "not_configured":
        return errorJson(503, "El jukebox no está disponible", {
          reason: result.reason,
        })
    }
  } catch (error) {
    return handleUnexpected(error)
  }
}
