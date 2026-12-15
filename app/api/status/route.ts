import { readGuestSessionId } from "@/lib/auth"
import { clientIp, handleUnexpected, json } from "@/lib/http"
import { getGuestStatus, pinRetryAfter } from "@/lib/jukebox"
import { getNowPlaying } from "@/lib/spotify"

/**
 * Estado del invitado + lo que está sonando (si tiene sesión activa). En el
 * teclado, también cuánto le falta a esta IP para volver a probar el PIN.
 */
export async function GET(request: Request) {
  try {
    const status = await getGuestStatus(await readGuestSessionId())
    const nowPlaying = status.state === "active" ? await getNowPlaying() : null
    const pinWait =
      status.state === "needs_pin" ? await pinRetryAfter(clientIp(request)) : 0
    return json({ status, nowPlaying, pinRetryAfter: pinWait })
  } catch (error) {
    return handleUnexpected(error)
  }
}
