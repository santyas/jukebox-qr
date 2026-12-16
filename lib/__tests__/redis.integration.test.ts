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
// Fuera de un request de Next no hay cookies: el login exitoso escribe en un jar.
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: () => undefined,
    set: () => undefined,
    delete: () => undefined,
  }),
}))

const { getRedis, KEYS } = await import("@/lib/redis")
const jukebox = await import("@/lib/jukebox")
const {
  clearFailuresByPrefix,
  registerFailure,
  reserveAttempt,
  settleAttempt,
} = await import("@/lib/rate-limit")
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

describe("sesión: solo su titular la guarda (compare-and-set)", () => {
  it("una acción que termina después de vencer el lock no pisa el turno siguiente", async () => {
    const a = await jukebox.startSession()
    let b = ""
    mocks.playContext.mockImplementation(async () => {
      // El lock venció mientras se esperaba a Spotify y otro pasajero entró.
      await getRedis().del(KEYS.sessionLock)
      b = await jukebox.startSession()
    })
    await playForSession(a, "camionero")
    expect((await jukebox.getActiveSession())?.sessionId).toBe(b)
  })

  it("liberar el lock no borra el lock que tomó otro", async () => {
    await jukebox.withSessionLock(async () => {
      await getRedis().set(KEYS.sessionLock, "lock-de-otro")
    })
    expect(await getRedis().get(KEYS.sessionLock)).toBe("lock-de-otro")
  })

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

describe("reservas de intentos (una por pedido, con vencimiento propio)", () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const key = KEYS.pinFailuresIp("203.0.113.20")

  it("una reserva vencida no ocupa cupo, y liquidarla tarde no descuenta la de otro", async () => {
    const a = await reserveAttempt(key, 1, { ttlMs: 150 })
    expect(a.status).toBe("reserved")
    expect((await reserveAttempt(key, 1)).status).toBe("busy")
    await sleep(250)
    const c = await reserveAttempt(key, 1)
    expect(c.status).toBe("reserved")
    // A termina tarde: su resultado ya no cuenta y no libera el lugar de C.
    if (a.status === "reserved") await settleAttempt(key, a.id, "fail", 600)
    expect(await getRedis().get(key)).toBeNull()
    expect((await reserveAttempt(key, 1)).status).toBe("busy")
  })

  it("cada reserva vence por su cuenta aunque otra mantenga viva la clave", async () => {
    await reserveAttempt(key, 2, { ttlMs: 150 })
    await reserveAttempt(key, 2) // 30 s: la clave sigue existiendo
    expect((await reserveAttempt(key, 2)).status).toBe("busy")
    await sleep(250)
    expect((await reserveAttempt(key, 2)).status).toBe("reserved")
  })

  it("una reserva vencida no aplica su resultado aunque nadie la haya limpiado", async () => {
    await reserveAttempt(key, 5) // mantiene viva la clave de reservas
    const a = await reserveAttempt(key, 5, { ttlMs: 100 })
    if (a.status !== "reserved") throw new Error("sin reserva")
    await sleep(200)
    await settleAttempt(key, a.id, "fail", 600)
    expect(await getRedis().get(key)).toBeNull()
  })

  it("reintentar mientras está ocupado no prolonga una reserva abandonada", async () => {
    await reserveAttempt(key, 1, { ttlMs: 300 })
    const started = Date.now()
    let status = "busy"
    let busyAnswers = 0
    while (status === "busy" && Date.now() - started < 1500) {
      status = (await reserveAttempt(key, 1)).status
      if (status === "busy") busyAnswers++
      await sleep(50)
    }
    // Hubo reintentos rechazados mientras la reserva vivía, y aun así venció a tiempo.
    expect(busyAnswers).toBeGreaterThan(1)
    expect(status).toBe("reserved")
    expect(Date.now() - started).toBeLessThan(800)
  })

  it("liquidar dos veces la misma reserva (reintento de red) cuenta un solo fallo", async () => {
    const a = await reserveAttempt(key, 5)
    if (a.status !== "reserved") throw new Error("sin reserva")
    await settleAttempt(key, a.id, "fail", 600)
    await settleAttempt(key, a.id, "fail", 600)
    expect(Number(await getRedis().get(key))).toBe(1)
  })

  it("un acierto que termina después de rotar el PIN no borra fallos de la ventana nueva", async () => {
    const a = await reserveAttempt(key, 5)
    if (a.status !== "reserved") throw new Error("sin reserva")
    await clearFailuresByPrefix(KEYS.pinFailuresIpPrefix)
    const b = await reserveAttempt(key, 5)
    if (b.status !== "reserved") throw new Error("sin reserva")
    await settleAttempt(key, b.id, "fail", 600)
    await settleAttempt(key, a.id, "ok", 600)
    expect(Number(await getRedis().get(key))).toBe(1)
  })
})

describe("ventana de fallos (INCR con TTL atómico)", () => {
  it("un contador que quedó sin vencimiento lo recupera en el próximo fallo", async () => {
    // Estado que dejaba un corte entre INCR y EXPIRE.
    const key = KEYS.pinFailuresIp("203.0.113.9")
    await getRedis().set(key, 3)
    expect(await registerFailure(key, 60)).toBe(4)
    const ttl = await getRedis().ttl(key)
    expect(ttl).toBeGreaterThan(0)
    expect(ttl).toBeLessThanOrEqual(60)
  })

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

  it("una IP no puede probar más PINs que su límite aunque los mande a la vez", async () => {
    await getRedis().set(KEYS.pin, "123")
    await Promise.all(
      Array.from({ length: 15 }, (_, i) =>
        jukebox.attemptPin("198.51.100.2", String(200 + i))
      )
    )
    // Cada intento comparado contra el PIN real (y fallido) suma un fallo
    // global: exactamente el límite, ni más (concurrencia) ni menos (reservas
    // que rechazan intentos legítimos).
    expect(await getRedis().get<number>(KEYS.pinFailuresGlobal)).toBe(5)
  })

  it("con 4 fallos, dos ingresos correctos a la vez no quedan bloqueados por la ventana", async () => {
    await getRedis().set(KEYS.pin, "123")
    for (let i = 0; i < 4; i++) await jukebox.attemptPin("198.51.100.4", "999")
    const results = await Promise.all([
      jukebox.attemptPin("198.51.100.4", "123"),
      jukebox.attemptPin("198.51.100.4", "123"),
    ])
    // Uno entra; el otro, como mucho, espera unos segundos: nunca el bloqueo entero.
    expect(results.some((r) => r.ok)).toBe(true)
    // El otro entra o espera unos segundos ("busy"): nunca un error ni el bloqueo.
    for (const r of results) {
      expect(r.ok || (!r.ok && r.reason === "busy")).toBe(true)
    }
    expect(await getRedis().get(KEYS.pinFailuresIp("198.51.100.4"))).toBeNull()
  })

  it("una reserva con el formato anterior (contador) no rompe el ingreso", async () => {
    await getRedis().set(KEYS.pin, "123")
    await getRedis().set(`${KEYS.pinFailuresIp("198.51.100.6")}:inflight`, 1, {
      ex: 30,
    })
    expect(await jukebox.attemptPin("198.51.100.6", "123")).toMatchObject({
      ok: true,
    })
  })

  it("una lectura durante la rotación nunca ve el PIN nuevo con el número viejo", async () => {
    const old = await jukebox.ensurePin()
    const before = await jukebox.getPinGeneration()
    const seen: string[] = []
    let rotating = true
    const reader = (async () => {
      while (rotating) {
        const { pin, generation } = await jukebox.getPinWithGeneration()
        seen.push(`${pin}#${generation}`)
      }
    })()
    const { pin, generation } = await jukebox.rotatePin()
    rotating = false
    await reader
    for (const pair of seen) {
      expect([`${old}#${before}`, `${pin}#${generation}`]).toContain(pair)
    }
  })

  it("rotar el PIN libera también las IPs que agotaron sus intentos", async () => {
    await getRedis().set(KEYS.pin, "123")
    for (let i = 0; i < 5; i++) {
      await jukebox.attemptPin("198.51.100.3", "999")
    }
    expect(await jukebox.attemptPin("198.51.100.3", "123")).toMatchObject({
      reason: "rate_limited",
    })
    const pin = await jukebox.regeneratePin()
    expect(await jukebox.attemptPin("198.51.100.3", pin)).toMatchObject({
      ok: true,
    })
  })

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

describe("login de admin", () => {
  it("un login correcto limpia los fallos previos de su IP", async () => {
    const { POST } = await import("@/app/api/admin/login/route")
    const login = (secret: string) =>
      POST(
        new Request("http://127.0.0.1:3000/api/admin/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.52",
          },
          body: JSON.stringify({ secret }),
        })
      )
    for (let i = 0; i < 4; i++) await login(`incorrecta-${i}`)
    expect((await login(process.env.ADMIN_SECRET!)).status).toBe(200)
    const after = []
    for (let i = 0; i < 5; i++) after.push((await login(`otra-${i}`)).status)
    expect(after).toEqual([401, 401, 401, 401, 401])
  })

  it("con 4 fallos, dos logins correctos a la vez no reciben el bloqueo de 15 minutos", async () => {
    const { POST } = await import("@/app/api/admin/login/route")
    const login = (secret: string) =>
      POST(
        new Request("http://127.0.0.1:3000/api/admin/login", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-forwarded-for": "198.51.100.51",
          },
          body: JSON.stringify({ secret }),
        })
      )
    for (let i = 0; i < 4; i++) await login(`incorrecta-${i}`)
    const responses = await Promise.all([
      login(process.env.ADMIN_SECRET!),
      login(process.env.ADMIN_SECRET!),
    ])
    expect(responses.some((r) => r.status === 200)).toBe(true)
    for (const r of responses) {
      expect([200, 503]).toContain(r.status)
      if (r.status === 503) {
        expect(await r.clone().json()).toMatchObject({ reason: "busy" })
      }
    }
  })

  it("una IP no puede probar más contraseñas que su límite aunque las mande a la vez", async () => {
    const { POST } = await import("@/app/api/admin/login/route")
    const responses = await Promise.all(
      Array.from({ length: 15 }, (_, i) =>
        POST(
          new Request("http://127.0.0.1:3000/api/admin/login", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-forwarded-for": "198.51.100.50",
            },
            body: JSON.stringify({ secret: `incorrecta-${i}` }),
          })
        )
      )
    )
    expect(responses.filter((r) => r.status === 401).length).toBe(5)
    // El resto espera: 429 si la ventana ya se agotó, 503 si había intentos en curso.
    expect(
      responses.filter((r) => r.status === 429 || r.status === 503).length
    ).toBe(10)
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
