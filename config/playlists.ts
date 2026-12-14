/**
 * Botones que ve el pasajero. Para agregar o cambiar una playlist:
 * en Spotify, "Compartir" → "Copiar enlace a la playlist" y tomá el ID
 * (lo que va después de /playlist/ y antes de "?"). El URI es spotify:playlist:<ID>.
 *
 * Solo se muestran las playlists con un URI real: las que tienen
 * "REEMPLAZAR" quedan ocultas hasta que les cargues uno.
 *
 * Conviene usar playlists propias o que sigas desde tu cuenta: las editoriales
 * de Spotify a veces tienen restricciones de acceso por API.
 *
 * `color` se usa como fondo del botón con texto blanco: elegí tonos oscuros
 * o saturados para que se lea bien.
 */
export type Playlist = {
  id: string
  name: string
  color: string
  uri: `spotify:playlist:${string}`
}

export const PLAYLISTS = [
  {
    id: "camionero",
    name: "Camionero",
    color: "#dc2626",
    uri: "spotify:playlist:5pdD2e4uNr2uUU3DSqnCop",
  },
  {
    id: "pokito-de-rock",
    name: "Pokito de rock",
    color: "#7c3aed",
    uri: "spotify:playlist:1VXLxyL1eLbEyxPNbRX7TI",
  },
  {
    id: "cachengue",
    name: "Cachengue / Fiesta",
    color: "#db2777",
    // TODO: reemplazar por el URI de tu playlist (oculto hasta entonces)
    uri: "spotify:playlist:REEMPLAZAR_CACHENGUE",
  },
  {
    id: "electronica",
    name: "Electrónica",
    color: "#2563eb",
    // TODO: reemplazar por el URI de tu playlist (oculto hasta entonces)
    uri: "spotify:playlist:REEMPLAZAR_ELECTRONICA",
  },
  {
    id: "chill",
    name: "Chill / Lo-Fi",
    color: "#0f766e",
    // TODO: reemplazar por el URI de tu playlist (oculto hasta entonces)
    uri: "spotify:playlist:REEMPLAZAR_CHILL",
  },
  {
    id: "pop",
    name: "Pop / Hits",
    color: "#c2410c",
    // TODO: reemplazar por el URI de tu playlist (oculto hasta entonces)
    uri: "spotify:playlist:REEMPLAZAR_POP",
  },
] as const satisfies readonly Playlist[]

/** Los IDs de playlist de Spotify tienen 22 caracteres base62. */
const PLAYLIST_URI = /^spotify:playlist:[A-Za-z0-9]{22}$/

export function isPlaylistReady(playlist: Playlist): boolean {
  return PLAYLIST_URI.test(playlist.uri)
}

/** Las playlists que se muestran y se pueden reproducir. */
export const ACTIVE_PLAYLISTS: readonly Playlist[] =
  PLAYLISTS.filter(isPlaylistReady)

export function findPlaylist(id: string): Playlist | undefined {
  return ACTIVE_PLAYLISTS.find((playlist) => playlist.id === id)
}
