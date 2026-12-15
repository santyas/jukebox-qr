import "server-only"

import { getConfig } from "@/lib/config"
import {
  getActiveSession,
  getLock,
  getPinWithGeneration,
  getSessionSecondsLeft,
  isEnabled,
  type LockState,
} from "@/lib/jukebox"
import {
  getNowPlaying,
  getSelectedDevice,
  isSpotifyLinked,
  type NowPlaying,
  type SelectedDevice,
} from "@/lib/spotify"

export type AdminState = {
  pin: string
  /** Número de rotación del PIN: el panel no repone uno más viejo. */
  pinGeneration: number
  enabled: boolean
  lock: LockState | null
  session: {
    changesCount: number
    maxChanges: number
    secondsLeft: number
  } | null
  spotifyLinked: boolean
  device: SelectedDevice | null
  nowPlaying: NowPlaying | null
}

export async function getAdminState(): Promise<AdminState> {
  const [
    { pin, generation: pinGeneration },
    enabled,
    lock,
    session,
    secondsLeft,
    spotifyLinked,
    device,
  ] = await Promise.all([
    getPinWithGeneration(),
    isEnabled(),
    getLock(),
    getActiveSession(),
    getSessionSecondsLeft(),
    isSpotifyLinked(),
    getSelectedDevice(),
  ])
  return {
    pin,
    pinGeneration,
    enabled,
    lock,
    session:
      session && secondsLeft > 0
        ? {
            changesCount: session.changesCount,
            maxChanges: getConfig().MAX_CHANGES_PER_SESSION,
            secondsLeft,
          }
        : null,
    spotifyLinked,
    device,
    nowPlaying: spotifyLinked ? await getNowPlaying() : null,
  }
}
