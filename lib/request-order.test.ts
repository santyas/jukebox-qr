import { describe, expect, it } from "vitest"

import { RequestOrder } from "@/lib/request-order"

describe("RequestOrder", () => {
  it("una lectura sin nada en el medio vale", () => {
    const order = new RequestOrder()
    expect(order.isFresh(order.beginRead())).toBe(true)
  })

  it("un poll que empezó antes de un login no pisa el turno nuevo", () => {
    const order = new RequestOrder()
    const poll = order.beginRead()
    order.wrote() // el login terminó y la pantalla ya muestra el turno
    expect(order.isFresh(poll)).toBe(false)
    expect(order.accept(poll)).toBe(false)
  })

  it("con polls más lentos que el intervalo, cada respuesta igual se aplica", () => {
    // Mala señal: cada GET tarda 16 s y sale uno nuevo cada 15 s.
    const order = new RequestOrder()
    let pending = order.beginRead()
    for (let tick = 0; tick < 4; tick++) {
      const next = order.beginRead()
      expect(order.accept(pending)).toBe(true)
      pending = next
    }
    expect(order.accept(pending)).toBe(true)
  })

  it("una respuesta vieja no pisa a una más nueva que ya se aplicó", () => {
    const order = new RequestOrder()
    const older = order.beginRead()
    const newer = order.beginRead()
    expect(order.accept(newer)).toBe(true)
    expect(order.isFresh(older)).toBe(false)
    expect(order.accept(older)).toBe(false)
  })

  it("la lectura que arranca después de la escritura sí vale", () => {
    const order = new RequestOrder()
    order.wrote()
    expect(order.isFresh(order.beginRead())).toBe(true)
  })

  it("sabe si después de una escritura ya se mostró una lectura más nueva", () => {
    const order = new RequestOrder()
    const mark = order.mark()
    order.wrote()
    expect(order.appliedAfter(mark)).toBe(false)
    expect(order.accept(order.beginRead())).toBe(true)
    expect(order.appliedAfter(mark)).toBe(true)
  })
})
