import "server-only"

import { Redis } from "@upstash/redis"

let client: Redis | undefined

/**
 * Cliente REST de Upstash. `Redis.fromEnv()` acepta tanto
 * UPSTASH_REDIS_REST_URL/TOKEN como KV_REST_API_URL/TOKEN (Marketplace de Vercel).
 */
export function getRedis(): Redis {
  client ??= Redis.fromEnv()
  return client
}

export const KEYS = {
  pin: "jukebox:pin",
  enabled: "jukebox:enabled",
  activeSession: "jukebox:active_session",
  sessionLock: "jukebox:session_lock",
  locked: "jukebox:locked",
  pinFailuresGlobal: "jukebox:pin_failures",
  pinFailuresIp: (ip: string) => `ratelimit:pin:${ip}`,
  adminFailuresIp: (ip: string) => `ratelimit:admin:${ip}`,
  spotifyTokens: "spotify:tokens",
  spotifyRefreshLock: "spotify:refresh_lock",
  spotifyDevice: "spotify:device",
  spotifyNowPlaying: "spotify:now_playing",
} as const
