import { NextRequest } from "next/server"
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

const { setAdminCookie } = await import("@/lib/auth")
const { GET } = await import("./route")

beforeEach(async () => {
  jar.clear()
  await setAdminCookie()
  jar.set("jb_oauth_state", "state-vigente")
})

const callback = (query: string) =>
  GET(
    new NextRequest(`http://127.0.0.1:3000/api/admin/spotify/callback?${query}`)
  )

describe("callback de OAuth", () => {
  it("un callback viejo (otro state) no cancela la vinculación vigente", async () => {
    const response = await callback("code=abc&state=state-viejo")
    expect(response.headers.get("location")).toContain("spotify=invalid_state")
    expect(response.headers.get("set-cookie") ?? "").not.toContain(
      "jb_oauth_state"
    )
  })

  it("el callback que coincide y se cancela limpia el state", async () => {
    const response = await callback("error=access_denied&state=state-vigente")
    expect(response.headers.get("location")).toContain("spotify=denied")
    expect(response.headers.get("set-cookie") ?? "").toContain(
      "jb_oauth_state=;"
    )
  })
})
