import { describe, expect, it } from "vitest"

import { exhaust, initialSnapshot, nextSnapshot } from "@/lib/guest-view"
import type { GuestStatus } from "@/lib/jukebox"

const active = (changesLeft: number, turn = "turno-a"): GuestStatus => ({
  state: "active",
  turn,
  secondsLeft: 600,
  changesLeft,
  maxChanges: 20,
  cooldownSeconds: 0,
})

describe("vista del pasajero", () => {
  it("entrar o salir del turno abre una vista nueva; un poll del mismo turno no", () => {
    const start = initialSnapshot({ state: "needs_pin" }, 0)
    const turn = nextSnapshot(start, active(20), 1)
    expect(turn.view).toBe(start.view + 1)
    expect(nextSnapshot(turn, active(19), 2).view).toBe(turn.view)
    expect(nextSnapshot(turn, { state: "needs_pin" }, 3).view).toBe(
      turn.view + 1
    )
  })

  it("una respuesta pedida en otra vista no cambia la pantalla", () => {
    const turnA = nextSnapshot(
      initialSnapshot({ state: "needs_pin" }, 0),
      active(0),
      1
    )
    const pad = nextSnapshot(turnA, { state: "needs_pin" }, 2)
    // Un 503 "apagado" que pidió el teclado anterior llega tarde.
    const turnB = nextSnapshot(pad, active(20), 3)
    expect(nextSnapshot(turnB, { state: "disabled" }, 4, pad.view)).toBe(turnB)
  })

  it("un 409 del turno anterior no deja sin saldo al turno nuevo", () => {
    const turnA = nextSnapshot(
      initialSnapshot({ state: "needs_pin" }, 0),
      active(0),
      1
    )
    const pad = nextSnapshot(turnA, { state: "needs_pin" }, 2)
    const turnB = nextSnapshot(pad, active(20), 3)
    expect(exhaust(turnB, turnA.view)).toBe(turnB)
  })

  it("un 409 del turno vigente pone el saldo en cero y conserva el reloj", () => {
    const turn = nextSnapshot(
      initialSnapshot({ state: "needs_pin" }, 0),
      active(5),
      1
    )
    const after = exhaust(turn, turn.view)
    expect(after.status).toMatchObject({ state: "active", changesLeft: 0 })
    expect(after.at).toBe(turn.at)
  })

  it("si otro ingreso reemplaza el turno sin pasar por el teclado, es otra vista", () => {
    const turnA = nextSnapshot(
      initialSnapshot({ state: "needs_pin" }, 0),
      active(5, "turno-a"),
      1
    )
    // Otra pestaña con la misma cookie abrió un turno nuevo; el poll lo trae directo.
    const turnB = nextSnapshot(turnA, active(20, "turno-b"), 2)
    expect(turnB.view).toBe(turnA.view + 1)
    expect(exhaust(turnB, turnA.view)).toBe(turnB)
  })
})
