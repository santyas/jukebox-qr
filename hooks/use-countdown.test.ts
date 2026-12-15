import { describe, expect, it } from "vitest"

import { formatClock, secondsRemaining } from "@/hooks/use-countdown"

describe("secondsRemaining", () => {
  const start = 1_000_000

  it("sin cuenta activa es cero", () => {
    expect(secondsRemaining(null, start)).toBe(0)
  })

  it("una espera de 3 s arranca en 3 aunque el reloj interno esté congelado de antes", () => {
    // Regresión: el reloj se congelaba sin cuenta activa y una espera nueva
    // arrancaba mostrando 13 (3 s + los 10 s que llevaba parado).
    const staleTick = start - 10_000
    expect(secondsRemaining({ start, end: start + 3000 }, staleTick)).toBe(3)
  })

  it("baja de a un segundo y termina en cero, sin negativos", () => {
    const window = { start, end: start + 3000 }
    expect(
      [0, 1000, 2000, 2999, 3000, 9000].map((ms) =>
        secondsRemaining(window, start + ms)
      )
    ).toEqual([3, 2, 1, 1, 0, 0])
  })

  it("redondea hacia arriba: con 200 ms restantes todavía muestra 1", () => {
    expect(secondsRemaining({ start, end: start + 1200 }, start + 1000)).toBe(1)
  })
})

describe("formatClock", () => {
  it.each([
    [0, "0:00"],
    [9, "0:09"],
    [60, "1:00"],
    [903, "15:03"],
  ])("%i s → %s", (seconds, text) => {
    expect(formatClock(seconds)).toBe(text)
  })
})
