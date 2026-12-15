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
  pinFailuresIpPrefix: "ratelimit:pin:",
  pinFailuresIp: (ip: string) => `ratelimit:pin:${ip}`,
  adminFailuresIp: (ip: string) => `ratelimit:admin:${ip}`,
  spotifyTokens: "spotify:tokens",
  spotifyRefreshLock: "spotify:refresh_lock",
  spotifyDevice: "spotify:device",
  spotifyNowPlaying: "spotify:now_playing",
} as const

/**
 * Operaciones que tienen que ser atómicas. Un script de Lua corre entero en
 * Redis sin que otro comando se meta en el medio (Upstash los soporta por REST).
 */
export const SCRIPTS = {
  /** Borra un lock solo si todavía es nuestro (KEYS[1], ARGV[1] = token). */
  releaseLock: `if redis.call("GET", KEYS[1]) == ARGV[1] then return redis.call("DEL", KEYS[1]) end return 0`,
  /**
   * Guarda la sesión conservando su TTL solo si la clave sigue siendo de ese
   * turno (ARGV[1] = '"sessionId":"<id>"', ARGV[2] = la sesión en JSON).
   */
  saveSessionIfOwner: `local current = redis.call("GET", KEYS[1]) if not current or not string.find(current, ARGV[1], 1, true) then return 0 end redis.call("SET", KEYS[1], ARGV[2], "KEEPTTL") return 1`,
  /** Suma un fallo; si la clave no tiene vencimiento, se lo pone (ARGV[1] = segundos). */
  incrWindow: `local count = redis.call("INCR", KEYS[1]) if redis.call("TTL", KEYS[1]) < 0 then redis.call("EXPIRE", KEYS[1], ARGV[1]) end return count`,
} as const
