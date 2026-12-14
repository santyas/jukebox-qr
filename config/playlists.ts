/**
 * Géneros que ve el pasajero. Para cambiar una playlist:
 * en Spotify, "Compartir" → "Copiar enlace a la playlist" y tomá el ID
 * (lo que va después de /playlist/ y antes de "?"). El URI es spotify:playlist:<ID>.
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
    id: "rock-nacional",
    name: "Rock Nacional",
    color: "#dc2626",
    // TODO: reemplazar por el URI de tu playlist
    uri: "spotify:playlist:REEMPLAZAR_ROCK_NACIONAL",
  },
  {
    id: "cachengue",
    name: "Cachengue / Fiesta",
    color: "#db2777",
    // TODO: reemplazar por el URI de tu playlist
    uri: "spotify:playlist:REEMPLAZAR_CACHENGUE",
  },
  {
    id: "electronica",
    name: "Electrónica",
    color: "#2563eb",
    // TODO: reemplazar por el URI de tu playlist
    uri: "spotify:playlist:REEMPLAZAR_ELECTRONICA",
  },
  {
    id: "chill",
    name: "Chill / Lo-Fi",
    color: "#0f766e",
    // TODO: reemplazar por el URI de tu playlist
    uri: "spotify:playlist:REEMPLAZAR_CHILL",
  },
  {
    id: "pop",
    name: "Pop / Hits",
    color: "#c2410c",
    // TODO: reemplazar por el URI de tu playlist
    uri: "spotify:playlist:REEMPLAZAR_POP",
  },
] as const satisfies readonly Playlist[]

export type PlaylistId = (typeof PLAYLISTS)[number]["id"]

export function findPlaylist(id: string): Playlist | undefined {
  return PLAYLISTS.find((playlist) => playlist.id === id)
}

export function findPlaylistByUri(uri: string | null | undefined) {
  if (!uri) return undefined
  return PLAYLISTS.find((playlist) => playlist.uri === uri)
}
