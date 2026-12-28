import { describe, expect, it } from "vitest"

import {
  feedbackDurationMs,
  playedText,
  skippedText,
} from "@/components/jukebox/feedback"

describe("avisos del pasajero", () => {
  it("las confirmaciones se borran solas a los pocos segundos", () => {
    expect(feedbackDurationMs({ tone: "ok", text: "x" })).toBe(3000)
  })

  it("los errores quedan hasta la próxima acción", () => {
    expect(feedbackDurationMs({ tone: "error", text: "x" })).toBeNull()
  })

  it("al saltar de tema, el aviso dice que ya pasó (no anuncia el próximo)", () => {
    expect(skippedText("next")).toBe("Listo, pasamos al tema siguiente.")
    expect(skippedText("previous")).toBe("Listo, volvimos al tema anterior.")
  })

  it("al elegir una playlist, dice cuál suena", () => {
    expect(playedText("Camionero")).toBe("¡Listo! Ahora suena Camionero.")
  })
})
