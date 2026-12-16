import { beforeEach, describe, expect, it, vi } from "vitest"

const jar = vi.hoisted(() => new Map<string, string>())
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name)! } : undefined,
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}))

const { guestActionError } = await import("@/lib/guest-response")

beforeEach(() => {
  jar.clear()
  jar.set("jb_guest", "token-del-pasajero")
})

describe("guestActionError", () => {
  it("agotar los cambios no cierra el turno: se pueden seguir pasando temas", async () => {
    const response = await guestActionError({
      ok: false,
      reason: "limit_reached",
    })
    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({ reason: "limit_reached" })
    expect(jar.get("jb_guest")).toBe("token-del-pasajero")
  })

  it("una sesión inválida sí borra la cookie", async () => {
    const response = await guestActionError({
      ok: false,
      reason: "session_invalid",
    })
    expect(response.status).toBe(403)
    expect(jar.has("jb_guest")).toBe(false)
  })
})
