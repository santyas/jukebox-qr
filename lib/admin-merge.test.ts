import { describe, expect, it } from "vitest"

import { mergePin } from "@/lib/admin-merge"

describe("mergePin", () => {
  const shown = { pin: "111", pinGeneration: 3 }

  it("una lectura con una rotación más nueva reemplaza el PIN", () => {
    expect(mergePin(shown, { pin: "222", pinGeneration: 4 })).toEqual({
      pin: "222",
      pinGeneration: 4,
    })
  })

  it("una lectura que se leyó antes de la última rotación no repone el PIN viejo", () => {
    expect(mergePin(shown, { pin: "000", pinGeneration: 2 })).toEqual(shown)
  })

  it("el PIN confirmado por un POST viejo no pisa uno más nuevo de otra pestaña", () => {
    const fromOtherTab = { pin: "333", pinGeneration: 5 }
    expect(mergePin(fromOtherTab, { pin: "222", pinGeneration: 4 })).toEqual(
      fromOtherTab
    )
  })
})
