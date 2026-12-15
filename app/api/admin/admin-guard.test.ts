/**
 * Toda ruta de app/api/admin exige la cookie de admin. El test descubre las
 * rutas solo: una ruta nueva sin guard lo pone en rojo sin tocar este archivo.
 * Se llama a cada handler sin cookie, con basura y con una cookie de invitado
 * válida (otra audiencia), y se exige que no haga nada: sin 2xx, sin escribir
 * en Redis y sin hablar con Spotify.
 */
import { readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"

import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { FakeRedis } from "@/test/fake-redis"

const mocks = vi.hoisted(() => ({
  redis: undefined as unknown as FakeRedis,
  jar: new Map<string, string>(),
}))

vi.mock("@/lib/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/redis")>()),
  getRedis: () => mocks.redis,
}))
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      mocks.jar.has(name) ? { name, value: mocks.jar.get(name)! } : undefined,
    set: (name: string, value: string) => void mocks.jar.set(name, value),
    delete: (name: string) => void mocks.jar.delete(name),
  }),
}))

// Rutas públicas a propósito: el login (con su propio rate limit) y el logout.
const PUBLIC = new Set(["login/route.ts", "logout/route.ts"])
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const

const adminDir = fileURLToPath(new URL(".", import.meta.url))
function findRoutes(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return findRoutes(path)
    return name === "route.ts" ? [relative(adminDir, path)] : []
  })
}
const routes = findRoutes(adminDir).filter((route) => !PUBLIC.has(route))

async function guestToken(): Promise<string> {
  const { setGuestCookie } = await import("@/lib/auth")
  await setGuestCookie("guest-session")
  const token = mocks.jar.get("jb_guest")!
  mocks.jar.clear()
  return token
}

const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  mocks.redis = new FakeRedis()
  mocks.jar.clear()
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

describe("guard de las rutas de admin", () => {
  it("encuentra las rutas (si no, el test no prueba nada)", () => {
    expect(routes.length).toBeGreaterThanOrEqual(9)
  })

  describe.each(routes)("%s", (route) => {
    it.each(["sin cookie", "cookie basura", "cookie de invitado"] as const)(
      "%s: no responde 2xx ni toca Redis ni Spotify",
      async (scenario) => {
        if (scenario === "cookie basura") mocks.jar.set("jb_admin", "x.y.z")
        if (scenario === "cookie de invitado") {
          mocks.jar.set("jb_admin", await guestToken())
        }

        const mod = (await import(`./${route}`)) as Record<string, unknown>
        const handlers = METHODS.filter((m) => typeof mod[m] === "function")
        expect(handlers.length).toBeGreaterThan(0)

        for (const method of handlers) {
          const url =
            "http://127.0.0.1:3000/api/admin/x?code=abc&state=def&spotify=1"
          const request = new NextRequest(url, {
            method,
            ...(method === "GET"
              ? {}
              : {
                  body: JSON.stringify({ enabled: false, id: "d", name: "n" }),
                  headers: { "Content-Type": "application/json" },
                }),
          })
          const handler = mod[method] as (r: NextRequest) => Promise<Response>
          const response = await handler(request)

          expect(response.status, `${method} ${route}`).not.toBeLessThan(300)
          expect(response.status, `${method} ${route}`).not.toBe(304)
          const location = response.headers.get("location") ?? ""
          expect(location).not.toContain("accounts.spotify.com")
          // Borrar la cookie de state (valor vacío) está bien; crearla, no.
          expect(response.headers.get("set-cookie") ?? "").not.toMatch(
            /jb_oauth_state=[^;]/
          )
        }
        expect(fetchMock).not.toHaveBeenCalled()
        expect(mocks.redis.size()).toBe(0)
      }
    )
  })
})
