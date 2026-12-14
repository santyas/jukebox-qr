import { readGuestSessionId } from "@/lib/auth"
import { handleUnexpected, json } from "@/lib/http"
import { getGuestStatus } from "@/lib/jukebox"
import { getNowPlaying } from "@/lib/spotify"

/** Estado del invitado + lo que está sonando (si tiene sesión activa). */
export async function GET() {
  try {
    const status = await getGuestStatus(await readGuestSessionId())
    const nowPlaying = status.state === "active" ? await getNowPlaying() : null
    return json({ status, nowPlaying })
  } catch (error) {
    return handleUnexpected(error)
  }
}
