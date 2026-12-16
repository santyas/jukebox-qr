import { createHash } from "node:crypto"

import { decodeJwt, SignJWT } from "jose"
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
const { resetConfigForTests } = await import("@/lib/config")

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

  it("emitida con un ADMIN_SECRET, deja de valer al cambiarlo (la de invitado sigue)", async () => {
    const original = process.env.ADMIN_SECRET
    try {
      await auth.setAdminCookie()
      await auth.setGuestCookie("pasajero-1")
      process.env.ADMIN_SECRET = "otra-contraseña-de-admin"
      resetConfigForTests()
      expect(await auth.isAdmin()).toBe(false)
      expect(await auth.readGuestSessionId()).toBe("pasajero-1")
    } finally {
      process.env.ADMIN_SECRET = original
      resetConfigForTests()
    }
  })

  it("el contenido legible de la cookie no sirve para probar contraseñas", async () => {
    await auth.setAdminCookie()
    const payload = decodeJwt(jar.get("jb_admin")!)
    const secret = process.env.ADMIN_SECRET!
    // Con solo el secreto (sin SESSION_SECRET) no se puede recalcular nada del token.
    const derivable = [
      createHash("sha256").update(`jukebox-admin:${secret}`).digest("hex"),
      createHash("sha256").update(secret).digest("hex"),
    ]
    for (const value of Object.values(payload)) {
      for (const hash of derivable) {
        expect(hash.startsWith(String(value))).toBe(false)
      }
    }
  })

  it("la huella depende de SESSION_SECRET: con la misma contraseña, otra clave no la reproduce", async () => {
    const original = process.env.SESSION_SECRET
    try {
      await auth.setAdminCookie()
      const first = decodeJwt(jar.get("jb_admin")!).sv
      process.env.SESSION_SECRET =
        "otra-clave-de-sesion-de-al-menos-32-caracteres"
      resetConfigForTests()
      await auth.setAdminCookie()
      const second = decodeJwt(jar.get("jb_admin")!).sv
      expect(typeof first).toBe("string")
      expect(second).not.toBe(first)
    } finally {
      process.env.SESSION_SECRET = original
      resetConfigForTests()
    }
  })

  it("un token de admin sin versión del secreto no alcanza", async () => {
    jar.set("jb_admin", await adminToken({ role: "admin" }))
    expect(await auth.isAdmin()).toBe(false)
  })
})
