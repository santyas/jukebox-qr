import { describe, expect, it } from "vitest"

import { keyPrefix } from "@/lib/key-prefix"
import { buildKeys } from "@/lib/redis"

describe("prefijo de claves por entorno", () => {
  it.each([
    [{ VERCEL_ENV: "production", NODE_ENV: "production" }, ""],
    [{ VERCEL_ENV: "preview", NODE_ENV: "production" }, "preview:"],
    [{ VERCEL_ENV: "development", NODE_ENV: "development" }, "dev:"],
    // Un entorno personalizado de Vercel tampoco escribe en las de producción.
    [{ VERCEL_ENV: "staging", NODE_ENV: "production" }, "preview:"],
    // Fuera de Vercel: `next start` es producción, `next dev` y los tests no.
    [{ NODE_ENV: "production" }, ""],
    [{ NODE_ENV: "development" }, "dev:"],
    [{ NODE_ENV: "test" }, "dev:"],
  ])("%j → %j", (env, prefix) => {
    expect(keyPrefix(env)).toBe(prefix)
  })

  it("en producción las claves son exactamente las de siempre (no quedan datos huérfanos)", () => {
    const keys = buildKeys("")
    expect({
      pin: keys.pin,
      pinGeneration: keys.pinGeneration,
      enabled: keys.enabled,
      activeSession: keys.activeSession,
      sessionLock: keys.sessionLock,
      locked: keys.locked,
      pinFailuresGlobal: keys.pinFailuresGlobal,
      pinFailuresIpPrefix: keys.pinFailuresIpPrefix,
      pinFailuresIp: keys.pinFailuresIp("1.2.3.4"),
      adminFailuresIp: keys.adminFailuresIp("1.2.3.4"),
      spotifyTokens: keys.spotifyTokens,
      spotifyRefreshLock: keys.spotifyRefreshLock,
      spotifyDevice: keys.spotifyDevice,
      spotifyNowPlaying: keys.spotifyNowPlaying,
    }).toEqual({
      pin: "jukebox:pin",
      pinGeneration: "jukebox:pin_generation",
      enabled: "jukebox:enabled",
      activeSession: "jukebox:active_session",
      sessionLock: "jukebox:session_lock",
      locked: "jukebox:locked",
      pinFailuresGlobal: "jukebox:pin_failures",
      pinFailuresIpPrefix: "ratelimit:pin:",
      pinFailuresIp: "ratelimit:pin:1.2.3.4",
      adminFailuresIp: "ratelimit:admin:1.2.3.4",
      spotifyTokens: "spotify:tokens",
      spotifyRefreshLock: "spotify:refresh_lock",
      spotifyDevice: "spotify:device",
      spotifyNowPlaying: "spotify:now_playing",
    })
  })

  it("en preview todas las claves llevan el prefijo", () => {
    const keys = buildKeys("preview:")
    const values = [
      ...Object.values(keys).filter((v) => typeof v === "string"),
      keys.pinFailuresIp("1.2.3.4"),
      keys.adminFailuresIp("1.2.3.4"),
    ]
    for (const value of values) expect(value.startsWith("preview:")).toBe(true)
  })
})
