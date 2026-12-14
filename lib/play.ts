import "server-only"

import { findPlaylist } from "@/config/playlists"
import { getConfig } from "@/lib/config"
import {
  cooldownRemaining,
  getActiveSession,
  getLock,
  isEnabled,
  saveSessionKeepingTtl,
  withSessionLock,
} from "@/lib/jukebox"
import { playContext, SpotifyError, type SpotifyErrorCode } from "@/lib/spotify"

export type PlayResult =
  | { ok: true }
  | {
      ok: false
      reason:
        | "unknown_playlist"
        | "disabled"
        | "locked"
        | "session_invalid"
        | "limit_reached"
    }
  | { ok: false; reason: "cooldown"; retryAfter: number }
  | { ok: false; reason: "spotify"; code: SpotifyErrorCode }

/**
 * Cambia la playlist para la sesión del invitado. Todo ocurre dentro del lock
 * de sesión: validación, llamada a Spotify y actualización del contador.
 * Si Spotify falla, el cambio no se descuenta.
 */
export async function playForSession(
  sessionId: string,
  playlistId: string
): Promise<PlayResult> {
  const playlist = findPlaylist(playlistId)
  if (!playlist) return { ok: false, reason: "unknown_playlist" }

  const [lock, enabled] = await Promise.all([getLock(), isEnabled()])
  if (lock) return { ok: false, reason: "locked" }
  if (!enabled) return { ok: false, reason: "disabled" }

  return withSessionLock(async (): Promise<PlayResult> => {
    const session = await getActiveSession()
    if (!session || session.sessionId !== sessionId) {
      return { ok: false, reason: "session_invalid" }
    }
    if (session.changesCount >= getConfig().MAX_CHANGES_PER_SESSION) {
      return { ok: false, reason: "limit_reached" }
    }
    const now = Date.now()
    const wait = cooldownRemaining(session, now)
    if (wait > 0) return { ok: false, reason: "cooldown", retryAfter: wait }

    try {
      await playContext(playlist.uri)
    } catch (error) {
      if (error instanceof SpotifyError) {
        console.error(`[jukebox] Spotify: ${error.message}`)
        return { ok: false, reason: "spotify", code: error.code }
      }
      throw error
    }

    const saved = await saveSessionKeepingTtl({
      ...session,
      changesCount: session.changesCount + 1,
      lastChangeAt: now,
    })
    // La música ya cambió; si la sesión venció justo ahora, igual cuenta como éxito.
    if (!saved) console.warn("[jukebox] La sesión venció durante el cambio")
    return { ok: true }
  })
}
