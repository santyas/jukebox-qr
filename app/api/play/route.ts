import { z } from "zod"

import { clearGuestCookie, readGuestSessionId } from "@/lib/auth"
import { errorJson, handleUnexpected, json, readJson } from "@/lib/http"
import { getGuestStatus } from "@/lib/jukebox"
import { playForSession } from "@/lib/play"

const bodySchema = z.object({ playlistId: z.string().min(1).max(64) })

export async function POST(request: Request) {
  const body = bodySchema.safeParse(await readJson(request))
  if (!body.success) {
    return errorJson(400, "Playlist inválida", { reason: "unknown_playlist" })
  }

  try {
    const sessionId = await readGuestSessionId()
    if (!sessionId) {
      return errorJson(403, "Tu turno terminó", { reason: "session_invalid" })
    }

    const result = await playForSession(sessionId, body.data.playlistId)
    if (result.ok) {
      return json({ ok: true, status: await getGuestStatus(sessionId) })
    }

    switch (result.reason) {
      case "unknown_playlist":
        return errorJson(400, "Playlist inválida", { reason: result.reason })
      case "session_invalid":
      case "limit_reached":
        await clearGuestCookie()
        return errorJson(403, "Tu turno terminó", { reason: result.reason })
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
  } catch (error) {
    return handleUnexpected(error)
  }
}
