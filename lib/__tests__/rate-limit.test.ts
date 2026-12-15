import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { FakeRedis } from "@/test/fake-redis"

const mocks = vi.hoisted(() => ({ redis: undefined as unknown as FakeRedis }))

vi.mock("@/lib/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/redis")>()),
  getRedis: () => mocks.redis,
}))

const { SCRIPTS } = await import("@/lib/redis")
const { reserveAttempt, settleAttempt } = await import("@/lib/rate-limit")

const key = "ratelimit:pin:10.0.0.1"

beforeEach(() => {
  mocks.redis = new FakeRedis()
  vi.useFakeTimers({ now: new Date("2026-12-15T12:00:00Z"), toFake: ["Date"] })
})

afterEach(() => {
  vi.useRealTimers()
})

describe("reserveAttempt", () => {
  it("si la reserva tardó en confirmarse, no habilita a comparar y libera el lugar", async () => {
    const evalOriginal = mocks.redis.eval.bind(mocks.redis)
    const spy = vi
      .spyOn(mocks.redis, "eval")
      .mockImplementation(
        async (script: string, keys: string[], args: unknown[]) => {
          const result = await evalOriginal(script, keys, args)
          // Redis respondió, pero la respuesta llegó 20 s después.
          if (script === SCRIPTS.reserveAttempt) {
            vi.setSystemTime(Date.now() + 20_000)
          }
          return result
        }
      )
    expect((await reserveAttempt(key, 1)).status).toBe("busy")
    spy.mockRestore()
    expect((await reserveAttempt(key, 1)).status).toBe("reserved")
  })
})

describe("settleAttempt", () => {
  it("informa si aplicó el resultado o si la reserva ya no estaba vigente", async () => {
    const reservation = await reserveAttempt(key, 5)
    if (reservation.status !== "reserved") throw new Error("sin reserva")
    expect(await settleAttempt(key, reservation.id, "fail", 600)).toEqual({
      applied: true,
      failures: 1,
    })
    expect(await settleAttempt(key, reservation.id, "fail", 600)).toEqual({
      applied: false,
      failures: 1,
    })
  })
})
