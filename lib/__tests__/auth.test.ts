import { SignJWT } from "jose"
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

const auth = await import("@/lib/auth")

beforeEach(() => jar.clear())

async function adminToken(claims: Record<string, unknown>) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer("jukebox-qr")
    .setAudience("jukebox:admin")
    .setIssuedAt()
    .setExpirationTime("1h")
    .sign(new TextEncoder().encode(process.env.SESSION_SECRET))
}

describe("sesión de admin", () => {
  it("la cookie que emite el login es válida", async () => {
    await auth.setAdminCookie()
    expect(await auth.isAdmin()).toBe(true)
  })

  it("cambiar ADMIN_SECRET invalida las sesiones abiertas con el anterior", async () => {
    // Token firmado bien pero emitido con otro ADMIN_SECRET.
    jar.set("jb_admin", await adminToken({ role: "admin", sv: "otro-secreto" }))
    expect(await auth.isAdmin()).toBe(false)
  })

  it("un token de admin sin versión del secreto no alcanza", async () => {
    jar.set("jb_admin", await adminToken({ role: "admin" }))
    expect(await auth.isAdmin()).toBe(false)
  })
})
