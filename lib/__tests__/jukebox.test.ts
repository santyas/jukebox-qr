import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { FakeRedis } from "@/test/fake-redis"

const mocks = vi.hoisted(() => ({
  redis: undefined as unknown as FakeRedis,
  onGlobalLockout: vi.fn(),
}))

vi.mock("@/lib/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/redis")>()),
  getRedis: () => mocks.redis,
}))
vi.mock("@/lib/notify", () => ({ onGlobalLockout: mocks.onGlobalLockout }))

const { KEYS } = await import("@/lib/redis")
const jukebox = await import("@/lib/jukebox")

beforeEach(() => {
  mocks.redis = new FakeRedis()
  mocks.onGlobalLockout.mockReset()
  vi.useFakeTimers({ now: new Date("2026-12-14T12:00:00Z"), toFake: ["Date"] })
})

afterEach(() => {
  vi.useRealTimers()
})

const advance = (ms: number) => vi.setSystemTime(Date.now() + ms)

describe("PIN", () => {
  it("conserva los ceros a la izquierda aunque Upstash lo deserialice como número", async () => {
    mocks.redis.rawSet(KEYS.pin, "042")
    expect(await jukebox.getPin()).toBe("042")
    mocks.redis.rawSet(KEYS.pin, "7")
    expect(await jukebox.getPin()).toBe("007")
  })

  it("genera PIN de 3 dígitos distinto al anterior", () => {
    for (let i = 0; i < 200; i++) {
      const pin = jukebox.generatePin("123")
      expect(pin).toMatch(/^\d{3}$/)
      expect(pin).not.toBe("123")
    }
  })

  it("ensurePin crea un PIN solo si no existe", async () => {
    const first = await jukebox.ensurePin()
    expect(await jukebox.ensurePin()).toBe(first)
  })
})

describe("attemptPin", () => {
  beforeEach(async () => {
    await mocks.redis.set(KEYS.pin, "123")
  })

  it("con el PIN correcto crea una sesión con el TTL configurado", async () => {
    const result = await jukebox.attemptPin("1.1.1.1", "123")
    expect(result.ok).toBe(true)
    expect(await mocks.redis.ttl(KEYS.activeSession)).toBe(15 * 60)
    if (!result.ok) return
    const status = await jukebox.getGuestStatus(result.sessionId)
    expect(status).toMatchObject({
      state: "active",
      changesLeft: 4,
      maxChanges: 4,
    })
  })

  it("cada turno tiene un identificador opaco distinto (no es el id de sesión)", async () => {
    const first = await jukebox.attemptPin("1.1.1.2", "123")
    const second = await jukebox.attemptPin("1.1.1.2", "123")
    if (!first.ok || !second.ok) throw new Error("sin ingreso")
    const statusA = await jukebox.getGuestStatus(first.sessionId)
    const statusB = await jukebox.getGuestStatus(second.sessionId)
    expect(statusA.state).toBe("needs_pin") // lo desplazó el segundo
    if (statusB.state !== "active") throw new Error("sin turno")
    expect(statusB.turn).toMatch(/^[\w-]{8,}$/)
    expect(statusB.turn).not.toContain(second.sessionId)
    const again = await jukebox.attemptPin("1.1.1.2", "123")
    if (!again.ok) throw new Error("sin ingreso")
    const statusC = await jukebox.getGuestStatus(again.sessionId)
    if (statusC.state !== "active") throw new Error("sin turno")
    expect(statusC.turn).not.toBe(statusB.turn)
  })

  it("un ingreso nuevo desplaza al pasajero anterior", async () => {
    const first = await jukebox.attemptPin("1.1.1.1", "123")
    const second = await jukebox.attemptPin("2.2.2.2", "123")
    if (!first.ok || !second.ok) throw new Error("login falló")
    expect(await jukebox.getGuestStatus(first.sessionId)).toEqual({
      state: "needs_pin",
    })
    expect((await jukebox.getGuestStatus(second.sessionId)).state).toBe(
      "active"
    )
  })

  it("bloquea la IP después de 5 fallos, incluso con el PIN correcto", async () => {
    for (let i = 4; i >= 1; i--) {
      expect(await jukebox.attemptPin("1.1.1.1", "999")).toEqual({
        ok: false,
        reason: "wrong_pin",
        attemptsLeft: i,
      })
    }
    expect(await jukebox.attemptPin("1.1.1.1", "999")).toMatchObject({
      reason: "rate_limited",
    })
    const blocked = await jukebox.attemptPin("1.1.1.1", "123")
    expect(blocked).toMatchObject({ ok: false, reason: "rate_limited" })
    if (!blocked.ok && blocked.reason === "rate_limited") {
      expect(blocked.retryAfter).toBeGreaterThan(0)
      expect(blocked.retryAfter).toBeLessThanOrEqual(600)
    }
    // Otra IP no queda afectada.
    expect((await jukebox.attemptPin("2.2.2.2", "123")).ok).toBe(true)
  })

  it("la ventana por IP se libera a los 10 minutos", async () => {
    for (let i = 0; i < 5; i++) await jukebox.attemptPin("1.1.1.1", "999")
    advance(10 * 60 * 1000 + 1000)
    expect((await jukebox.attemptPin("1.1.1.1", "123")).ok).toBe(true)
  })

  it("dispara el bloqueo global a los 30 fallos y avisa una sola vez", async () => {
    const session = await jukebox.attemptPin("9.9.9.9", "123")
    for (let i = 0; i < 30; i++) {
      await jukebox.attemptPin(`10.0.0.${i}`, "000")
    }
    expect(await jukebox.getLock()).toMatchObject({ failures: 30 })
    expect(mocks.onGlobalLockout).toHaveBeenCalledTimes(1)
    expect(await jukebox.attemptPin("10.0.1.1", "123")).toEqual({
      ok: false,
      reason: "locked",
    })
    // El bloqueo expulsa la sesión activa.
    if (session.ok) {
      expect(await jukebox.getGuestStatus(session.sessionId)).toEqual({
        state: "locked",
      })
    }
  })

  it("generar un PIN nuevo levanta el bloqueo y expulsa la sesión", async () => {
    for (let i = 0; i < 30; i++) await jukebox.attemptPin(`10.0.0.${i}`, "000")
    const pin = await jukebox.regeneratePin()
    expect(pin).not.toBe("123")
    expect(await jukebox.getLock()).toBeNull()
    expect((await jukebox.attemptPin("10.0.1.1", pin)).ok).toBe(true)
  })

  it("al terminar de rotar el PIN no queda ningún turno abierto con el viejo", async () => {
    const old = await jukebox.ensurePin()
    await mocks.redis.set(KEYS.sessionLock, "lock-de-otro")
    // Los dos esperan el lock: un ingreso con el PIN viejo y la rotación.
    const attempt = jukebox.attemptPin("10.0.0.9", old)
    await new Promise((resolve) => setTimeout(resolve, 50))
    const rotation = jukebox.regeneratePin()
    await mocks.redis.del(KEYS.sessionLock)
    await Promise.all([attempt, rotation])
    expect(await jukebox.getActiveSession()).toBeNull()
  })

  it("un PIN correcto que espera el lock no entra si el jukebox se apagó", async () => {
    const pin = await jukebox.ensurePin()
    await mocks.redis.set(KEYS.sessionLock, "lock-de-otro")
    const attempt = jukebox.attemptPin("10.0.0.9", pin)
    await new Promise((resolve) => setTimeout(resolve, 50))
    await jukebox.setEnabled(false)
    await mocks.redis.del(KEYS.sessionLock)
    expect(await attempt).toEqual({ ok: false, reason: "disabled" })
    expect(await jukebox.getActiveSession()).toBeNull()
  })

  it("un PIN correcto que el dueño rotó mientras esperaba no borra los fallos previos", async () => {
    const pin = await jukebox.ensurePin()
    const wrong = pin === "999" ? "998" : "999"
    await jukebox.attemptPin("10.0.0.8", wrong)
    await jukebox.attemptPin("10.0.0.8", wrong)
    await mocks.redis.set(KEYS.sessionLock, "lock-de-otro")
    const attempt = jukebox.attemptPin("10.0.0.8", pin)
    await new Promise((resolve) => setTimeout(resolve, 50))
    await mocks.redis.set(KEYS.pin, pin === "555" ? "556" : "555")
    await mocks.redis.del(KEYS.sessionLock)
    expect(await attempt).toEqual({
      ok: false,
      reason: "wrong_pin",
      attemptsLeft: 3,
    })
    expect(Number(await mocks.redis.get(KEYS.pinFailuresIp("10.0.0.8")))).toBe(
      2
    )
  })

  it("informa cuánto le falta a una IP bloqueada, y nada después de rotar el PIN", async () => {
    const pin = await jukebox.ensurePin()
    const wrong = pin === "999" ? "998" : "999"
    expect(await jukebox.pinRetryAfter("10.0.0.7")).toBe(0)
    for (let i = 0; i < 5; i++) await jukebox.attemptPin("10.0.0.7", wrong)
    const waiting = await jukebox.pinRetryAfter("10.0.0.7")
    expect(waiting).toBeGreaterThan(0)
    expect(waiting).toBeLessThanOrEqual(600)
    await jukebox.regeneratePin()
    expect(await jukebox.pinRetryAfter("10.0.0.7")).toBe(0)
  })

  it("si falla cerrar la reserva después de crear el turno, el ingreso igual se entrega", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const pin = await jukebox.ensurePin()
    const { SCRIPTS } = await import("@/lib/redis")
    const evalOriginal = mocks.redis.eval.bind(mocks.redis)
    vi.spyOn(mocks.redis, "eval").mockImplementation(
      async (script: string, keys: string[], args: unknown[]) => {
        if (script === SCRIPTS.settleAttempt) throw new Error("ECONNRESET")
        return evalOriginal(script, keys, args)
      }
    )
    const result = await jukebox.attemptPin("10.0.0.6", pin)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(await jukebox.getActiveSession()).toMatchObject({
        sessionId: result.sessionId,
      })
    }
  })

  it("un fallo que la reserva ya no registra no suma al bloqueo global y responde ocupado", async () => {
    const pin = await jukebox.ensurePin()
    const { SCRIPTS } = await import("@/lib/redis")
    const evalOriginal = mocks.redis.eval.bind(mocks.redis)
    vi.spyOn(mocks.redis, "eval").mockImplementation(
      async (script: string, keys: string[], args: unknown[]) =>
        script === SCRIPTS.settleAttempt
          ? [0, 0] // la reserva venció antes de cerrarse
          : evalOriginal(script, keys, args)
    )
    const wrong = pin === "999" ? "998" : "999"
    expect(await jukebox.attemptPin("10.0.0.5", wrong)).toEqual({
      ok: false,
      reason: "busy",
    })
    expect(await mocks.redis.get(KEYS.pinFailuresGlobal)).toBeNull()
  })

  it("cada rotación del PIN tiene un número mayor que la anterior", async () => {
    await jukebox.ensurePin()
    expect(await jukebox.getPinGeneration()).toBe(0)
    const first = await jukebox.rotatePin()
    const second = await jukebox.rotatePin()
    expect(first.generation).toBe(1)
    expect(second.generation).toBe(2)
    expect(await jukebox.getPin()).toBe(second.pin)
    expect(await jukebox.getPinGeneration()).toBe(2)
  })

  it("si la reserva vence mientras el PIN espera el lock, no se crea el turno", async () => {
    const pin = await jukebox.ensurePin()
    await mocks.redis.set(KEYS.sessionLock, "lock-de-otro")
    const attempt = jukebox.attemptPin("10.0.0.4", pin)
    await new Promise((resolve) => setTimeout(resolve, 50))
    advance(31_000) // la reserva (30 s) venció mientras esperaba
    await mocks.redis.del(KEYS.sessionLock)
    expect(await attempt).toEqual({ ok: false, reason: "busy" })
    expect(await jukebox.getActiveSession()).toBeNull()
  })

  it("no deja entrar si el jukebox está apagado", async () => {
    await jukebox.setEnabled(false)
    expect(await jukebox.attemptPin("1.1.1.1", "123")).toEqual({
      ok: false,
      reason: "disabled",
    })
    expect(await jukebox.getGuestStatus(null)).toEqual({ state: "disabled" })
    await jukebox.setEnabled(true)
    expect(await jukebox.getGuestStatus(null)).toEqual({ state: "needs_pin" })
  })
})
