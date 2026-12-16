import "server-only"

import { findPlaylist } from "@/config/playlists"
import { getConfig } from "@/lib/config"
import { logError } from "@/lib/log"
import {
  cooldownRemaining,
  getActiveSession,
  getLock,
  isEnabled,
  saveSessionKeepingTtl,
  withSessionLock,
} from "@/lib/jukebox"
import {
  playContext,
  skipTrack,
  SpotifyError,
  type SkipDirection,
  type SpotifyErrorCode,
} from "@/lib/spotify"

export type GuestActionResult =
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

export type PlayResult = GuestActionResult
export type SkipResult = Exclude<
  GuestActionResult,
  { reason: "unknown_playlist" | "limit_reached" }
>

/**
 * Ejecuta una acción del invitado dentro del lock de sesión: valida el turno,
 * aplica la espera entre acciones, llama a Spotify y registra la acción.
 * Si Spotify falla, no se descuenta nada ni se reinicia la espera.
 *
 * Apagar, bloquear o expulsar corta las acciones nuevas (se vuelve a mirar
 * dentro del lock); una que Spotify ya recibió termina igual.
 */
async function runGuestAction(
  sessionId: string,
  countsAsChange: boolean,
  action: () => Promise<void>
): Promise<GuestActionResult> {
  const [lock, enabled] = await Promise.all([getLock(), isEnabled()])
  if (lock) return { ok: false, reason: "locked" }
  if (!enabled) return { ok: false, reason: "disabled" }

  return withSessionLock(async (): Promise<GuestActionResult> => {
    // El dueño pudo apagar o el jukebox bloquearse mientras se esperaba el lock.
    const [lockNow, enabledNow] = await Promise.all([getLock(), isEnabled()])
    if (lockNow) return { ok: false, reason: "locked" }
    if (!enabledNow) return { ok: false, reason: "disabled" }

    const session = await getActiveSession()
    if (!session || session.sessionId !== sessionId) {
      return { ok: false, reason: "session_invalid" }
    }
    if (
      countsAsChange &&
      session.changesCount >= getConfig().MAX_CHANGES_PER_SESSION
    ) {
      return { ok: false, reason: "limit_reached" }
    }
    const wait = cooldownRemaining(session, Date.now())
    if (wait > 0) return { ok: false, reason: "cooldown", retryAfter: wait }

    try {
      await action()
    } catch (error) {
      if (error instanceof SpotifyError) {
        logError("Spotify", error)
        return { ok: false, reason: "spotify", code: error.code }
      }
      throw error
    }

    // La espera arranca cuando Spotify confirma: una llamada lenta no la consume.
    const saved = await saveSessionKeepingTtl({
      ...session,
      changesCount: session.changesCount + (countsAsChange ? 1 : 0),
      lastChangeAt: Date.now(),
    })
    // La música ya cambió; si el turno venció o pasó a otro, igual es un éxito
    // para este pedido (y el turno de otro no se toca).
    if (!saved) console.warn("[jukebox] El turno terminó durante el cambio")
    return { ok: true }
  })
}

/** Cambia la playlist: descuenta un cambio del turno. */
export async function playForSession(
  sessionId: string,
  playlistId: string
): Promise<PlayResult> {
  const playlist = findPlaylist(playlistId)
  if (!playlist) return { ok: false, reason: "unknown_playlist" }
  return runGuestAction(sessionId, true, () => playContext(playlist.uri))
}

/** Pasa de tema: no descuenta cambios, solo respeta la espera entre acciones. */
export async function skipForSession(
  sessionId: string,
  direction: SkipDirection
): Promise<SkipResult> {
  return runGuestAction(sessionId, false, () =>
    skipTrack(direction)
  ) as Promise<SkipResult>
}
