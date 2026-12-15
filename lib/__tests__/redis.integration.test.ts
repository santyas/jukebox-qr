/**
 * Garantías que ejecuta Redis, probadas contra un Redis real a través del
 * proxy REST de Upstash (compose.test.yaml). Los tests unitarios usan
 * test/fake-redis.ts, que codifica nuestro modelo de Upstash: si ese modelo
 * está mal, solo estos tests lo ven.
 */
import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  playContext: vi.fn(),
  skipTrack: vi.fn(),
  onGlobalLockout: vi.fn(),
}))

vi.mock("@/lib/spotify", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/spotify")>()),
  playContext: mocks.playContext,
  skipTrack: mocks.skipTrack,
}))
vi.mock("@/lib/notify", () => ({ onGlobalLockout: mocks.onGlobalLockout }))

const { getRedis, KEYS } = await import("@/lib/redis")
const jukebox = await import("@/lib/jukebox")
const { registerFailure } = await import("@/lib/rate-limit")
const { playForSession, skipForSession } = await import("@/lib/play")
const spotify = await import("@/lib/spotify")

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(() => {
  mocks.playContext.mockReset().mockImplementation(() => sleep(100))
  mocks.skipTrack.mockReset().mockImplementation(() => sleep(100))
  mocks.onGlobalLockout.mockReset()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})

describe("lock de sesión (SET NX PX)", () => {
  it("deja pasar de a una sección crítica por vez", async () => {
    let inside = 0
    let maxInside = 0
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        jukebox.withSessionLock(async () => {
          inside++
          maxInside = Math.max(maxInside, inside)
          await sleep(60)
          inside--
          return i
        })
      )
    )
    expect(maxInside).toBe(1)
    expect(results.sort()).toEqual([0, 1, 2, 3, 4])
    expect(await getRedis().exists(KEYS.sessionLock)).toBe(0)
  })

  it("cinco cambios simultáneos: uno suena y el resto choca con la espera", async () => {
    const sessionId = await jukebox.startSession()
    const results = await Promise.all(
      Array.from({ length: 5 }, () => playForSession(sessionId, "camionero"))
    )
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    expect(
      results.filter((r) => !r.ok && r.reason === "cooldown")
    ).toHaveLength(4)
    expect(mocks.playContext).toHaveBeenCalledTimes(1)
    expect(await jukebox.getActiveSession()).toMatchObject({ changesCount: 1 })
  })

  it("un cambio y un salto simultáneos no pasan los dos", async () => {
    const sessionId = await jukebox.startSession()
    const [play, skip] = await Promise.all([
      playForSession(sessionId, "camionero"),
      skipForSession(sessionId, "next"),
    ])
    expect([play.ok, skip.ok].filter(Boolean)).toHaveLength(1)
    expect(
      mocks.playContext.mock.calls.length + mocks.skipTrack.mock.calls.length
    ).toBe(1)
  })
})

describe("sesión con SET XX KEEPTTL", () => {
  it("guardar un cambio no reinicia el vencimiento del turno", async () => {
    await jukebox.startSession()
    await getRedis().expire(KEYS.activeSession, 5)
    const session = (await jukebox.getActiveSession())!
    expect(
      await jukebox.saveSessionKeepingTtl({ ...session, changesCount: 1 })
    ).toBe(true)
    const ttl = await getRedis().ttl(KEYS.activeSession)
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(5)
  })

  it("no revive una sesión expulsada", async () => {
    await jukebox.startSession()
    const session = (await jukebox.getActiveSession())!
    await jukebox.kickSession()
    expect(await jukebox.saveSessionKeepingTtl(session)).toBe(false)
    expect(await jukebox.getActiveSession()).toBeNull()
  })
})

describe("ventana de fallos (SET NX EX + INCR)", () => {
  it("cuenta exacto con pedidos simultáneos y la ventana no se reinicia", async () => {
    const key = KEYS.pinFailuresIp("203.0.113.7")
    const counts = await Promise.all(
      Array.from({ length: 20 }, () => registerFailure(key, 60))
    )
    expect(counts.sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, i) => i + 1)
    )
    await getRedis().expire(key, 5)
    await registerFailure(key, 60)
    const ttl = await getRedis().ttl(key)
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(5)
  })
})

describe("PIN con la serialización real de Upstash", () => {
  it.each(["007", "042", "100", "999"])(
    "el PIN %s se lee igual y se acepta",
    async (pin) => {
      await getRedis().set(KEYS.pin, pin)
      expect(await jukebox.getPin()).toBe(pin)
      expect(await jukebox.attemptPin("198.51.100.1", pin)).toMatchObject({
        ok: true,
      })
    }
  )

  // Falla conocida (hallazgo J1): attemptPin lee el contador antes de sumarlo,
  // así que los intentos simultáneos de una IP pasan todos el chequeo. El tope
  // real lo pone el bloqueo global. Al arreglarlo, sacar `.fails`.
  it.fails(
    "una IP no puede probar más PINs que su límite aunque los mande a la vez",
    async () => {
      await getRedis().set(KEYS.pin, "123")
      await Promise.all(
        Array.from({ length: 15 }, (_, i) =>
          jukebox.attemptPin("198.51.100.2", String(200 + i))
        )
      )
      // Cada intento comparado contra el PIN real suma un fallo a la IP.
      expect(
        await getRedis().get<number>(KEYS.pinFailuresIp("198.51.100.2"))
      ).toBeLessThanOrEqual(5)
    }
  )

  it("el bloqueo global avisa una sola vez con intentos simultáneos", async () => {
    await getRedis().set(KEYS.pin, "123")
    await Promise.all(
      Array.from({ length: 40 }, (_, i) =>
        jukebox.attemptPin(`192.0.2.${i}`, "999")
      )
    )
    expect(mocks.onGlobalLockout).toHaveBeenCalledTimes(1)
    expect((await jukebox.getLock())?.failures).toBeGreaterThanOrEqual(30)
    expect(await jukebox.attemptPin("192.0.2.200", "123")).toEqual({
      ok: false,
      reason: "locked",
    })
  })
})

describe("renovación del token de Spotify", () => {
  it("cinco pedidos simultáneos con el token vencido renuevan una sola vez", async () => {
    await getRedis().set(KEYS.spotifyTokens, {
      access_token: "old-access",
      refresh_token: "old-refresh",
      expires_at: Date.now() - 1000,
    })
    const realFetch = globalThis.fetch
    const tokenCalls = vi.fn()
    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input instanceof Request ? input.url : input)
        if (!url.startsWith("https://accounts.spotify.com/")) {
          return realFetch(input, init)
        }
        tokenCalls()
        await sleep(300)
        return Response.json({ access_token: "new-access", expires_in: 3600 })
      }
    )
    try {
      const tokens = await Promise.all(
        Array.from({ length: 5 }, () => spotify.getValidSpotifyToken())
      )
      expect(tokens).toEqual(Array(5).fill("new-access"))
      expect(tokenCalls).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
