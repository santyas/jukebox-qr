import { describe, expect, it, vi } from "vitest"

import { logError, safeErrorMessage } from "@/lib/log"
import { SpotifyError } from "@/lib/spotify"

describe("logError", () => {
  it("no escribe el comando de Upstash (que trae el PIN o los tokens)", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {})
    const error = new Error(
      'ERR max requests limit exceeded, command was: ["set","spotify:tokens","{\\"access_token\\":\\"BQ-secreto\\",\\"refresh_token\\":\\"AQ-secreto\\"}"]'
    )
    error.name = "UpstashError"
    logError("Guardar tokens", error)

    expect(spy).toHaveBeenCalledTimes(1)
    const logged = JSON.stringify(spy.mock.calls[0])
    expect(logged).not.toContain("secreto")
    expect(logged).toContain("ERR max requests limit exceeded")
    expect(logged).toContain("UpstashError")
  })

  it("conserva el código de un error de Spotify y recorta mensajes largos", () => {
    const message = safeErrorMessage(
      new SpotifyError("no_device", "x".repeat(1000), 404)
    )
    expect(message).toContain("no_device")
    expect(message.length).toBeLessThanOrEqual(320)
  })

  it("no escribe el cuerpo que Upstash copia cuando no puede parsear la respuesta", () => {
    const error = new Error(
      'Unable to parse response body: {"result":"{\\"refresh_token\\":\\"AQ-secreto'
    )
    error.name = "UpstashJSONParseError"
    const message = safeErrorMessage(error)
    expect(message).not.toContain("secreto")
    expect(message).toContain("UpstashJSONParseError")
  })

  it("no escribe el fragmento que copia el parser de JSON (una respuesta de tokens rota)", () => {
    let error: unknown
    try {
      // El mensaje de Node incluye el texto: Unexpected token 'B', "BQ-secreto…"
      JSON.parse("BQ-secreto-largo")
    } catch (caught) {
      error = caught
    }
    const message = safeErrorMessage(error)
    expect(message).not.toContain("secreto")
    expect(message).toContain("SyntaxError")
  })

  it("acepta cualquier cosa que se tire, no solo Error", () => {
    expect(safeErrorMessage("texto suelto")).toBe("texto suelto")
    expect(safeErrorMessage(undefined)).toBe("undefined")
  })
})
