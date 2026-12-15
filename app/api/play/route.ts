import { z } from "zod"

import { readGuestSessionId } from "@/lib/auth"
import { guestActionError } from "@/lib/guest-response"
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
    if (!result.ok) return guestActionError(result)
    // La acción ya se aplicó: si leer el estado falla, el cliente lo refresca.
    const status = await getGuestStatus(sessionId).catch(() => null)
    return json({ ok: true, status })
  } catch (error) {
    return handleUnexpected(error)
  }
}
