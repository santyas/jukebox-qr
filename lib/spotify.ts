import "server-only"

import { getConfig } from "@/lib/config"
import { logWarning } from "@/lib/log"
import { getRedis, KEYS, SCRIPTS } from "@/lib/redis"

const ACCOUNTS_URL = "https://accounts.spotify.com"
const API_URL = "https://api.spotify.com/v1"

export const SPOTIFY_SCOPES = [
  "user-modify-playback-state",
  "user-read-playback-state",
] as const

/** Margen para renovar el access_token antes de que venza. */
const REFRESH_MARGIN_MS = 2 * 60 * 1000
const REFRESH_LOCK_MS = 10_000
const NOW_PLAYING_CACHE_SECONDS = 10
/** Ninguna llamada a Spotify puede colgar una acción (ni el lock de sesión). */
const SPOTIFY_TIMEOUT_MS = 5000

/**
 * fetch con timeout. Un corte de red o un timeout es un SpotifyError
 * "unavailable": la acción no se cuenta y el pasajero ve "probá de nuevo".
 */
async function fetchWithTimeout(
  url: string,
  init: RequestInit
): Promise<Response> {
  try {
    return await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(SPOTIFY_TIMEOUT_MS),
    })
  } catch (error) {
    throw new SpotifyError(
      "unavailable",
      error instanceof Error && error.name === "TimeoutError"
        ? "Spotify no respondió a tiempo"
        : "No se pudo conectar con Spotify"
    )
  }
}

/** Borra la caché de "sonando ahora". Si Redis falla, la acción igual vale. */
async function invalidateNowPlaying(): Promise<void> {
  try {
    await getRedis().del(KEYS.spotifyNowPlaying)
  } catch (error) {
    logWarning("Invalidar la caché de sonando ahora", error)
  }
}

export type SpotifyTokens = {
  access_token: string
  refresh_token: string
  /** Epoch en milisegundos. */
  expires_at: number
}

export type SpotifyDevice = {
  id: string
  name: string
  type: string
  isActive: boolean
}

export type SelectedDevice = { id: string; name: string }

export type NowPlaying = {
  title: string
  artists: string
  imageUrl: string | null
  isPlaying: boolean
  contextUri: string | null
  deviceName: string | null
}

export type SpotifyErrorCode =
  | "not_linked"
  | "auth"
  | "no_device"
  | "premium_required"
  | "forbidden"
  | "rate_limited"
  | "unavailable"

export class SpotifyError extends Error {
  constructor(
    readonly code: SpotifyErrorCode,
    message: string,
    readonly status?: number
  ) {
    super(message)
    this.name = "SpotifyError"
  }
}

// ---------- OAuth ----------

export function buildAuthorizeUrl(state: string): string {
  const config = getConfig()
  const params = new URLSearchParams({
    response_type: "code",
    client_id: config.SPOTIFY_CLIENT_ID,
    scope: SPOTIFY_SCOPES.join(" "),
    redirect_uri: config.SPOTIFY_REDIRECT_URI,
    state,
    show_dialog: "true",
  })
  return `${ACCOUNTS_URL}/authorize?${params}`
}

type TokenResponse = {
  access_token: string
  refresh_token?: string
  expires_in: number
}

async function requestToken(body: URLSearchParams): Promise<TokenResponse> {
  const config = getConfig()
  const basic = Buffer.from(
    `${config.SPOTIFY_CLIENT_ID}:${config.SPOTIFY_CLIENT_SECRET}`
  ).toString("base64")
  const response = await fetchWithTimeout(`${ACCOUNTS_URL}/api/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
    cache: "no-store",
  })
  if (!response.ok) {
    // Solo el código de error de OAuth (p. ej. "invalid_grant"), nunca el cuerpo.
    const body = (await response.json().catch(() => null)) as {
      error?: unknown
    } | null
    const reason =
      typeof body?.error === "string" && /^[a-z_]{1,40}$/.test(body.error)
        ? body.error
        : "desconocido"
    throw new SpotifyError(
      "auth",
      `Spotify rechazó el token (${response.status}): ${reason}`,
      response.status
    )
  }
  return (await response.json()) as TokenResponse
}

export async function exchangeCodeForTokens(code: string): Promise<void> {
  const data = await requestToken(
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: getConfig().SPOTIFY_REDIRECT_URI,
    })
  )
  if (!data.refresh_token) {
    throw new SpotifyError("auth", "Spotify no devolvió refresh_token")
  }
  const tokens: SpotifyTokens = {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
  }
  await getRedis().set(KEYS.spotifyTokens, tokens)
  // Una cuenta recién vinculada no hereda la pista de la anterior.
  await invalidateNowPlaying()
}

export async function isSpotifyLinked(): Promise<boolean> {
  return (await getRedis().exists(KEYS.spotifyTokens)) === 1
}

export async function unlinkSpotify(): Promise<void> {
  await getRedis().del(KEYS.spotifyTokens, KEYS.spotifyNowPlaying)
}

async function readTokens(): Promise<SpotifyTokens> {
  const tokens = await getRedis().get<SpotifyTokens>(KEYS.spotifyTokens)
  if (!tokens) {
    throw new SpotifyError(
      "not_linked",
      "La cuenta de Spotify no está vinculada"
    )
  }
  return tokens
}

function isFresh(tokens: SpotifyTokens, now = Date.now()): boolean {
  return tokens.expires_at - now > REFRESH_MARGIN_MS
}

async function refreshTokens(current: SpotifyTokens): Promise<SpotifyTokens> {
  let data: TokenResponse
  try {
    data = await requestToken(
      new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: current.refresh_token,
      })
    )
  } catch (error) {
    // 400 = refresh_token vencido (dura 180 días) o revocado: hay que
    // volver a vincular. Se borran los tokens para que el admin lo muestre.
    if (error instanceof SpotifyError && error.status === 400) {
      await unlinkSpotify()
      throw new SpotifyError(
        "not_linked",
        "Spotify rechazó el refresh_token: volvé a vincular la cuenta"
      )
    }
    throw error
  }
  const tokens: SpotifyTokens = {
    access_token: data.access_token,
    // Spotify a veces rota el refresh_token: si viene uno nuevo, se guarda.
    refresh_token: data.refresh_token ?? current.refresh_token,
    expires_at: Date.now() + data.expires_in * 1000,
  }
  await getRedis().set(KEYS.spotifyTokens, tokens)
  return tokens
}

/**
 * Devuelve un access_token válido. Si faltan menos de 2 minutos para que
 * venza, lo renueva con el refresh_token. Un lock en Redis evita que dos
 * requests renueven a la vez; el que no tiene el lock espera el resultado.
 */
export async function getValidSpotifyToken(): Promise<string> {
  const redis = getRedis()
  const tokens = await readTokens()
  if (isFresh(tokens)) return tokens.access_token

  const lockToken = crypto.randomUUID()
  const acquired = await redis.set(KEYS.spotifyRefreshLock, lockToken, {
    nx: true,
    px: REFRESH_LOCK_MS,
  })
  if (acquired === "OK") {
    try {
      return (await refreshTokens(tokens)).access_token
    } finally {
      await redis.eval(
        SCRIPTS.releaseLock,
        [KEYS.spotifyRefreshLock],
        [lockToken]
      )
    }
  }

  const deadline = Date.now() + REFRESH_LOCK_MS
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    const latest = await readTokens()
    if (isFresh(latest)) return latest.access_token
  }
  throw new SpotifyError(
    "unavailable",
    "No se pudo renovar el token de Spotify"
  )
}

// ---------- API ----------

async function spotifyFetch(
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  const token = await getValidSpotifyToken()
  return fetchWithTimeout(`${API_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
    cache: "no-store",
  })
}

async function toSpotifyError(response: Response): Promise<SpotifyError> {
  let reason = ""
  try {
    const body = (await response.json()) as {
      error?: { message?: string; reason?: string }
    }
    reason = body.error?.reason ?? body.error?.message ?? ""
  } catch {
    // Cuerpo vacío o no JSON.
  }
  switch (response.status) {
    case 401:
      return new SpotifyError("auth", "Token de Spotify inválido", 401)
    case 403:
      return reason === "PREMIUM_REQUIRED"
        ? new SpotifyError(
            "premium_required",
            "Se necesita Spotify Premium",
            403
          )
        : new SpotifyError(
            "forbidden",
            `Spotify rechazó la acción: ${reason}`,
            403
          )
    case 404:
      return new SpotifyError("no_device", "No hay un reproductor activo", 404)
    case 429:
      return new SpotifyError("rate_limited", "Spotify pidió esperar", 429)
    default:
      return new SpotifyError(
        "unavailable",
        `Spotify respondió ${response.status}: ${reason}`,
        response.status
      )
  }
}

export async function getSelectedDevice(): Promise<SelectedDevice | null> {
  return (await getRedis().get<SelectedDevice>(KEYS.spotifyDevice)) ?? null
}

export async function setSelectedDevice(
  device: SelectedDevice | null
): Promise<void> {
  if (device) {
    await getRedis().set(KEYS.spotifyDevice, device)
  } else {
    await getRedis().del(KEYS.spotifyDevice)
  }
}

export async function listDevices(): Promise<SpotifyDevice[]> {
  const response = await spotifyFetch("/me/player/devices")
  if (!response.ok) throw await toSpotifyError(response)
  const body = (await response.json()) as {
    devices: Array<{
      id: string | null
      name: string
      type: string
      is_active: boolean
    }>
  }
  return body.devices
    .filter((device): device is typeof device & { id: string } => !!device.id)
    .map((device) => ({
      id: device.id,
      name: device.name,
      type: device.type,
      isActive: device.is_active,
    }))
}

async function startPlayback(
  contextUri: string,
  deviceId: string | null
): Promise<Response> {
  const query = deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ""
  return spotifyFetch(`/me/player/play${query}`, {
    method: "PUT",
    body: JSON.stringify({ context_uri: contextUri, position_ms: 0 }),
  })
}

/**
 * Reproduce la playlist desde la primera canción en el dispositivo elegido
 * en el admin. Si ese dispositivo no responde (404), reintenta en el
 * dispositivo activo de la cuenta.
 */
export async function playContext(contextUri: string): Promise<void> {
  const device = await getSelectedDevice()
  let response = await startPlayback(contextUri, device?.id ?? null)
  if (response.status === 404 && device) {
    console.warn(
      `[jukebox] El dispositivo "${device.name}" no respondió; uso el activo.`
    )
    response = await startPlayback(contextUri, null)
  }
  if (!response.ok) throw await toSpotifyError(response)
  await invalidateNowPlaying()
}

export type SkipDirection = "next" | "previous"

/**
 * Pasa al tema siguiente o anterior en el dispositivo elegido en el admin,
 * con el mismo reintento en el dispositivo activo si ese no responde (404).
 */
export async function skipTrack(direction: SkipDirection): Promise<void> {
  const device = await getSelectedDevice()
  const skip = (deviceId: string | null) =>
    spotifyFetch(
      `/me/player/${direction}${
        deviceId ? `?device_id=${encodeURIComponent(deviceId)}` : ""
      }`,
      { method: "POST" }
    )
  let response = await skip(device?.id ?? null)
  if (response.status === 404 && device) {
    console.warn(
      `[jukebox] El dispositivo "${device.name}" no respondió; uso el activo.`
    )
    response = await skip(null)
  }
  if (!response.ok) throw await toSpotifyError(response)
  await invalidateNowPlaying()
}

type PlayerResponse = {
  is_playing: boolean
  device?: { name?: string } | null
  context?: { uri?: string } | null
  item?: {
    name: string
    artists?: Array<{ name: string }>
    album?: { images?: Array<{ url: string; width: number | null }> }
    show?: {
      name: string
      images?: Array<{ url: string; width: number | null }>
    }
  } | null
}

function pickImage(
  images: Array<{ url: string; width: number | null }> | undefined
): string | null {
  if (!images?.length) return null
  const sorted = [...images].sort((a, b) => (a.width ?? 0) - (b.width ?? 0))
  return (sorted.find((image) => (image.width ?? 0) >= 160) ?? sorted.at(-1))!
    .url
}

function toNowPlaying(body: PlayerResponse): NowPlaying | null {
  const item = body.item
  if (!item) return null
  return {
    title: item.name,
    artists:
      item.artists?.map((artist) => artist.name).join(", ") ??
      item.show?.name ??
      "",
    imageUrl: pickImage(item.album?.images ?? item.show?.images),
    isPlaying: body.is_playing,
    contextUri: body.context?.uri ?? null,
    deviceName: body.device?.name ?? null,
  }
}

/**
 * Lo que está sonando, con caché de 10 s en Redis compartido entre todos los
 * visitantes. Es un dato accesorio: ante cualquier error (Spotify, red, JSON
 * roto, Redis) devuelve null y el estado principal se sigue cargando.
 */
export async function getNowPlaying(): Promise<NowPlaying | null> {
  try {
    const redis = getRedis()
    const cached = await redis.get<{ track: NowPlaying | null }>(
      KEYS.spotifyNowPlaying
    )
    if (cached) return cached.track

    let track: NowPlaying | null = null
    const response = await spotifyFetch("/me/player")
    if (response.status === 200) {
      track = toNowPlaying((await response.json()) as PlayerResponse)
    } else if (response.status !== 204) {
      throw await toSpotifyError(response)
    }
    await redis.set(
      KEYS.spotifyNowPlaying,
      { track },
      { ex: NOW_PLAYING_CACHE_SECONDS }
    )
    return track
  } catch (error) {
    logWarning("Sonando ahora", error)
    return null
  }
}
