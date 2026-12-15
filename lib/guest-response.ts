import "server-only"

import { clearGuestCookie } from "@/lib/auth"
import { errorJson } from "@/lib/http"
import type { GuestActionResult } from "@/lib/play"

/** Traduce el rechazo de una acción del invitado a una respuesta HTTP. */
export async function guestActionError(
  result: Extract<GuestActionResult, { ok: false }>
): Promise<Response> {
  switch (result.reason) {
    case "unknown_playlist":
      return errorJson(400, "Playlist inválida", { reason: result.reason })
    case "session_invalid":
      await clearGuestCookie()
      return errorJson(403, "Tu turno terminó", { reason: result.reason })
    case "limit_reached":
      // El turno sigue: se pueden pasar temas hasta que venza.
      return errorJson(409, "Usaste todos tus cambios de playlist", {
        reason: result.reason,
      })
    case "cooldown": {
      const response = errorJson(429, "Esperá un momento", {
        reason: result.reason,
        retryAfter: result.retryAfter,
      })
      response.headers.set("Retry-After", String(result.retryAfter))
      return response
    }
    case "disabled":
    case "locked":
      await clearGuestCookie()
      return errorJson(503, "El jukebox no está disponible", {
        reason: result.reason,
      })
    case "spotify":
      return errorJson(502, "Spotify no respondió", {
        reason: result.reason,
        code: result.code,
      })
  }
}
