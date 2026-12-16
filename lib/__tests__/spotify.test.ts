import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { FakeRedis } from "@/test/fake-redis"

const mocks = vi.hoisted(() => ({ redis: undefined as unknown as FakeRedis }))

vi.mock("@/lib/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/redis")>()),
  getRedis: () => mocks.redis,
}))

const { KEYS } = await import("@/lib/redis")
const spotify = await import("@/lib/spotify")
type SpotifyTokens = import("@/lib/spotify").SpotifyTokens

const fetchMock = vi.fn<typeof fetch>()

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

async function saveTokens(expiresInMs: number) {
  await mocks.redis.set(KEYS.spotifyTokens, {
    access_token: "old-access",
    refresh_token: "old-refresh",
    expires_at: Date.now() + expiresInMs,
  })
}

beforeEach(() => {
  mocks.redis = new FakeRedis()
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("getValidSpotifyToken", () => {
  it("falla con not_linked si no hay tokens", async () => {
    await expect(spotify.getValidSpotifyToken()).rejects.toMatchObject({
      code: "not_linked",
    })
  })

  it("usa el token guardado si faltan más de 2 minutos", async () => {
    await saveTokens(10 * 60 * 1000)
    expect(await spotify.getValidSpotifyToken()).toBe("old-access")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("renueva si faltan menos de 2 minutos y guarda el refresh_token rotado", async () => {
    await saveTokens(60 * 1000)
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        access_token: "new-access",
        refresh_token: "new-refresh",
        expires_in: 3600,
      })
    )
    expect(await spotify.getValidSpotifyToken()).toBe("new-access")

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe("https://accounts.spotify.com/api/token")
    expect(String(init?.body)).toContain("grant_type=refresh_token")
    expect(String(init?.body)).toContain("refresh_token=old-refresh")

    const saved = await mocks.redis.get<SpotifyTokens>(KEYS.spotifyTokens)
    expect(saved).toMatchObject({
      access_token: "new-access",
      refresh_token: "new-refresh",
    })
    expect(saved!.expires_at).toBeGreaterThan(Date.now() + 3500 * 1000)
    expect(await mocks.redis.get(KEYS.spotifyRefreshLock)).toBeNull()
  })

  it("conserva el refresh_token anterior si Spotify no manda uno nuevo", async () => {
    await saveTokens(0)
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ access_token: "new-access", expires_in: 3600 })
    )
    await spotify.getValidSpotifyToken()
    const saved = await mocks.redis.get<SpotifyTokens>(KEYS.spotifyTokens)
    expect(saved?.refresh_token).toBe("old-refresh")
  })
})

describe("refresh_token vencido", () => {
  it("borra los tokens y pide volver a vincular", async () => {
    await saveTokens(0)
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: "invalid_grant" }, 400)
    )
    await expect(spotify.getValidSpotifyToken()).rejects.toMatchObject({
      code: "not_linked",
    })
    expect(await spotify.isSpotifyLinked()).toBe(false)
  })
})

describe("playContext", () => {
  beforeEach(async () => {
    await saveTokens(10 * 60 * 1000)
  })

  it("reproduce desde el inicio en el dispositivo elegido", async () => {
    await spotify.setSelectedDevice({ id: "taxi-phone", name: "Celular" })
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
    await spotify.playContext("spotify:playlist:abc")

    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(
      "https://api.spotify.com/v1/me/player/play?device_id=taxi-phone"
    )
    expect(init?.method).toBe("PUT")
    expect(JSON.parse(String(init?.body))).toEqual({
      context_uri: "spotify:playlist:abc",
      position_ms: 0,
    })
  })

  it("si el dispositivo elegido da 404, reintenta en el activo", async () => {
    await spotify.setSelectedDevice({ id: "old-id", name: "Celular" })
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse(
          { error: { status: 404, reason: "NO_ACTIVE_DEVICE" } },
          404
        )
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    await spotify.playContext("spotify:playlist:abc")
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1]![0]).toBe(
      "https://api.spotify.com/v1/me/player/play"
    )
  })

  it("sin dispositivo disponible lanza no_device", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { status: 404 } }, 404)
    )
    await expect(
      spotify.playContext("spotify:playlist:abc")
    ).rejects.toMatchObject({
      code: "no_device",
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it("traduce PREMIUM_REQUIRED", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { status: 403, reason: "PREMIUM_REQUIRED" } }, 403)
    )
    await expect(
      spotify.playContext("spotify:playlist:abc")
    ).rejects.toMatchObject({
      code: "premium_required",
    })
  })
})

describe("skipTrack", () => {
  beforeEach(async () => {
    await saveTokens(10 * 60 * 1000)
  })

  it("pasa de tema en el dispositivo elegido", async () => {
    await spotify.setSelectedDevice({ id: "taxi-phone", name: "Celular" })
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
    await spotify.skipTrack("next")
    const [url, init] = fetchMock.mock.calls[0]!
    expect(url).toBe(
      "https://api.spotify.com/v1/me/player/next?device_id=taxi-phone"
    )
    expect(init?.method).toBe("POST")
  })

  it("si el dispositivo elegido da 404, reintenta en el activo", async () => {
    await spotify.setSelectedDevice({ id: "old-id", name: "Celular" })
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ error: { status: 404 } }, 404))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    await spotify.skipTrack("previous")
    expect(fetchMock.mock.calls[1]![0]).toBe(
      "https://api.spotify.com/v1/me/player/previous"
    )
  })
})

describe("getNowPlaying", () => {
  beforeEach(async () => {
    await saveTokens(10 * 60 * 1000)
  })

  it("arma el tema actual y lo cachea 10 segundos", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        is_playing: true,
        device: { name: "Celular" },
        context: { uri: "spotify:playlist:abc" },
        item: {
          name: "Tema",
          artists: [{ name: "A" }, { name: "B" }],
          album: {
            images: [
              { url: "big", width: 640 },
              { url: "mid", width: 300 },
              { url: "small", width: 64 },
            ],
          },
        },
      })
    )
    const track = await spotify.getNowPlaying()
    expect(track).toEqual({
      title: "Tema",
      artists: "A, B",
      imageUrl: "mid",
      isPlaying: true,
      contextUri: "spotify:playlist:abc",
      deviceName: "Celular",
    })
    expect(await spotify.getNowPlaying()).toEqual(track)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(await mocks.redis.ttl(KEYS.spotifyNowPlaying)).toBe(10)
  })

  it("ante un error de red devuelve null en vez de tirar", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"))
    expect(await spotify.getNowPlaying()).toBeNull()
  })

  it("ante una respuesta con JSON roto devuelve null en vez de tirar", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    fetchMock.mockResolvedValueOnce(
      new Response("<html>bad gateway</html>", { status: 200 })
    )
    expect(await spotify.getNowPlaying()).toBeNull()
  })

  it("devuelve null si no hay nada sonando (204)", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
    expect(await spotify.getNowPlaying()).toBeNull()
  })
})
