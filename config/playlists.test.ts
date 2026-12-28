import { describe, expect, it } from "vitest"

import {
  ACTIVE_PLAYLISTS,
  isPlaylistReady,
  PLAYLISTS,
} from "@/config/playlists"

describe("playlists", () => {
  it("solo muestra las que tienen un URI real", () => {
    expect(ACTIVE_PLAYLISTS.map((playlist) => playlist.id)).toEqual([
      "camionero",
      "mi-bokete",
      "technorockers",
    ])
  })

  it("los IDs son únicos", () => {
    const ids = PLAYLISTS.map((playlist) => playlist.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("reconoce URIs válidos e inválidos", () => {
    const base = { id: "x", name: "X", color: "#000" }
    expect(
      isPlaylistReady({
        ...base,
        uri: "spotify:playlist:5pdD2e4uNr2uUU3DSqnCop",
      })
    ).toBe(true)
    expect(
      isPlaylistReady({ ...base, uri: "spotify:playlist:REEMPLAZAR_POP" })
    ).toBe(false)
  })
})
