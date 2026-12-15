import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { FakeRedis } from "@/test/fake-redis"

const mocks = vi.hoisted(() => ({
  redis: undefined as unknown as FakeRedis,
  playContext: vi.fn(),
  skipTrack: vi.fn(),
}))

vi.mock("@/lib/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/redis")>()),
  getRedis: () => mocks.redis,
}))
vi.mock("@/lib/spotify", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/spotify")>()),
  playContext: mocks.playContext,
  skipTrack: mocks.skipTrack,
}))

const { KEYS } = await import("@/lib/redis")
const { SpotifyError } = await import("@/lib/spotify")
const jukebox = await import("@/lib/jukebox")
const { playForSession, skipForSession } = await import("@/lib/play")

let sessionId: string

beforeEach(async () => {
  mocks.redis = new FakeRedis()
  mocks.playContext.mockReset().mockResolvedValue(undefined)
  mocks.skipTrack.mockReset().mockResolvedValue(undefined)
  vi.useFakeTimers({ now: new Date("2026-12-14T12:00:00Z"), toFake: ["Date"] })
  vi.spyOn(console, "error").mockImplementation(() => {})
  sessionId = await jukebox.startSession()
})

afterEach(() => {
  vi.useRealTimers()
})

const advance = (ms: number) => vi.setSystemTime(Date.now() + ms)

describe("playForSession", () => {
  it("reproduce, suma un cambio y conserva el TTL de la sesión", async () => {
    advance(60_000)
    expect(await playForSession(sessionId, "camionero")).toEqual({
      ok: true,
    })
    expect(mocks.playContext).toHaveBeenCalledWith(
      expect.stringMatching(/^spotify:playlist:/)
    )
    const session = await jukebox.getActiveSession()
    expect(session).toMatchObject({ changesCount: 1, lastChangeAt: Date.now() })
    expect(await mocks.redis.ttl(KEYS.activeSession)).toBe(15 * 60 - 60)
  })

  it("si Spotify ya confirmó, un fallo al liberar el lock no convierte el cambio en error", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const { SCRIPTS } = await import("@/lib/redis")
    const evalOriginal = mocks.redis.eval.bind(mocks.redis)
    vi.spyOn(mocks.redis, "eval").mockImplementation(
      async (script: string, keys: string[], args: unknown[]) => {
        if (script === SCRIPTS.releaseLock) throw new Error("ECONNRESET")
        return evalOriginal(script, keys, args)
      }
    )
    expect(await playForSession(sessionId, "camionero")).toEqual({ ok: true })
    expect(await jukebox.getActiveSession()).toMatchObject({ changesCount: 1 })
  })

  it("exige 20 segundos entre cambios", async () => {
    await playForSession(sessionId, "camionero")
    advance(5_000)
    expect(await playForSession(sessionId, "pokito-de-rock")).toEqual({
      ok: false,
      reason: "cooldown",
      retryAfter: 15,
    })
    advance(15_000)
    expect(await playForSession(sessionId, "pokito-de-rock")).toEqual({
      ok: true,
    })
  })

  it("corta al llegar al máximo de cambios", async () => {
    for (let i = 0; i < 4; i++) {
      expect(await playForSession(sessionId, "camionero")).toEqual({ ok: true })
      advance(20_000)
    }
    expect(await playForSession(sessionId, "camionero")).toEqual({
      ok: false,
      reason: "limit_reached",
    })
    expect(mocks.playContext).toHaveBeenCalledTimes(4)
  })

  it("rechaza una sesión desplazada, expulsada o vencida", async () => {
    const newer = await jukebox.startSession()
    expect(await playForSession(sessionId, "camionero")).toEqual({
      ok: false,
      reason: "session_invalid",
    })
    await jukebox.kickSession()
    expect(await playForSession(newer, "camionero")).toMatchObject({
      reason: "session_invalid",
    })

    const another = await jukebox.startSession()
    advance(15 * 60 * 1000 + 1000)
    expect(await playForSession(another, "camionero")).toMatchObject({
      reason: "session_invalid",
    })
  })

  it("si Spotify falla, el cambio no se descuenta", async () => {
    mocks.playContext.mockRejectedValueOnce(
      new SpotifyError("no_device", "sin dispositivo", 404)
    )
    expect(await playForSession(sessionId, "camionero")).toEqual({
      ok: false,
      reason: "spotify",
      code: "no_device",
    })
    expect(await jukebox.getActiveSession()).toMatchObject({
      changesCount: 0,
      lastChangeAt: null,
    })
  })

  it("rechaza playlists desconocidas y el jukebox apagado o bloqueado", async () => {
    expect(await playForSession(sessionId, "cumbia-420")).toEqual({
      ok: false,
      reason: "unknown_playlist",
    })
    // Una playlist con URI de ejemplo está oculta y no se puede reproducir.
    expect(await playForSession(sessionId, "electronica")).toEqual({
      ok: false,
      reason: "unknown_playlist",
    })
    await jukebox.setEnabled(false)
    expect(await playForSession(sessionId, "camionero")).toEqual({
      ok: false,
      reason: "disabled",
    })
    await jukebox.setEnabled(true)
    await mocks.redis.set(KEYS.locked, { lockedAt: Date.now(), failures: 30 })
    expect(await playForSession(sessionId, "camionero")).toEqual({
      ok: false,
      reason: "locked",
    })
  })
})

describe("al confirmarse y al esperar el lock", () => {
  it("la espera se cuenta desde que Spotify confirma, no desde el toque", async () => {
    mocks.playContext.mockImplementation(async () => advance(5_000))
    await playForSession(sessionId, "camionero")
    expect(await jukebox.getActiveSession()).toMatchObject({
      lastChangeAt: Date.now(),
    })
  })

  it("si el dueño apaga mientras el pedido espera el lock, no se reproduce", async () => {
    await mocks.redis.set(KEYS.sessionLock, "lock-de-otro")
    const pending = playForSession(sessionId, "camionero")
    await new Promise((resolve) => setTimeout(resolve, 50))
    await jukebox.setEnabled(false)
    await mocks.redis.del(KEYS.sessionLock)
    expect(await pending).toEqual({ ok: false, reason: "disabled" })
    expect(mocks.playContext).not.toHaveBeenCalled()
  })
})

describe("skipForSession", () => {
  it("pasa de tema sin descontar cambios pero arranca la espera", async () => {
    expect(await skipForSession(sessionId, "next")).toEqual({ ok: true })
    expect(mocks.skipTrack).toHaveBeenCalledWith("next")
    expect(await jukebox.getActiveSession()).toMatchObject({
      changesCount: 0,
      lastChangeAt: Date.now(),
    })
  })

  it("comparte la espera con los cambios de playlist", async () => {
    await playForSession(sessionId, "camionero")
    advance(5_000)
    expect(await skipForSession(sessionId, "previous")).toEqual({
      ok: false,
      reason: "cooldown",
      retryAfter: 15,
    })
    advance(15_000)
    expect(await skipForSession(sessionId, "previous")).toEqual({ ok: true })
    advance(5_000)
    expect(await playForSession(sessionId, "camionero")).toMatchObject({
      reason: "cooldown",
    })
  })

  it("sigue funcionando después de agotar los cambios", async () => {
    for (let i = 0; i < 4; i++) {
      await playForSession(sessionId, "camionero")
      advance(20_000)
    }
    expect(await playForSession(sessionId, "camionero")).toMatchObject({
      reason: "limit_reached",
    })
    expect(await skipForSession(sessionId, "next")).toEqual({ ok: true })
  })

  it("rechaza sesiones inválidas y no registra la acción si Spotify falla", async () => {
    await jukebox.startSession()
    expect(await skipForSession(sessionId, "next")).toEqual({
      ok: false,
      reason: "session_invalid",
    })

    const current = await jukebox.startSession()
    mocks.skipTrack.mockRejectedValueOnce(
      new SpotifyError("no_device", "sin dispositivo", 404)
    )
    expect(await skipForSession(current, "next")).toEqual({
      ok: false,
      reason: "spotify",
      code: "no_device",
    })
    expect(await jukebox.getActiveSession()).toMatchObject({
      lastChangeAt: null,
    })
  })
})
