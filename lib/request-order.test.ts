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
  })

  it("entre dos lecturas solapadas, solo vale la más nueva", () => {
    const order = new RequestOrder()
    const older = order.beginRead()
    const newer = order.beginRead()
    expect(order.isFresh(older)).toBe(false)
    expect(order.isFresh(newer)).toBe(true)
  })

  it("la lectura que arranca después de la escritura sí vale", () => {
    const order = new RequestOrder()
    order.wrote()
    expect(order.isFresh(order.beginRead())).toBe(true)
  })
})
