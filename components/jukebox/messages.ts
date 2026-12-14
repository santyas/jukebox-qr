import type { SpotifyErrorCode } from "@/lib/spotify"

export function spotifyErrorMessage(
  code: SpotifyErrorCode | undefined
): string {
  switch (code) {
    case "no_device":
      return "El reproductor no está disponible ahora. Probá en un rato."
    case "premium_required":
    case "forbidden":
      return "Spotify no permitió el cambio."
    case "not_linked":
    case "auth":
      return "Spotify no está vinculado todavía."
    case "rate_limited":
      return "Spotify está saturado. Probá en unos segundos."
    default:
      return "Spotify no respondió. Probá de nuevo."
  }
}
