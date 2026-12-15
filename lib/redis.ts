import "server-only"

import { Redis } from "@upstash/redis"

import { keyPrefix } from "@/lib/key-prefix"

let client: Redis | undefined

/**
 * Cliente REST de Upstash. `Redis.fromEnv()` acepta tanto
 * UPSTASH_REDIS_REST_URL/TOKEN como KV_REST_API_URL/TOKEN (Marketplace de Vercel).
 */
export function getRedis(): Redis {
  client ??= Redis.fromEnv()
  return client
}

/** Claves de Redis con el prefijo del entorno (ver lib/key-prefix). */
export function buildKeys(prefix: string) {
  return {
    pin: `${prefix}jukebox:pin`,
    /** Sube en cada rotación: el panel muestra siempre el PIN más nuevo. */
    pinGeneration: `${prefix}jukebox:pin_generation`,
    enabled: `${prefix}jukebox:enabled`,
    activeSession: `${prefix}jukebox:active_session`,
    sessionLock: `${prefix}jukebox:session_lock`,
    locked: `${prefix}jukebox:locked`,
    pinFailuresGlobal: `${prefix}jukebox:pin_failures`,
    pinFailuresIpPrefix: `${prefix}ratelimit:pin:`,
    pinFailuresIp: (ip: string) => `${prefix}ratelimit:pin:${ip}`,
    adminFailuresIp: (ip: string) => `${prefix}ratelimit:admin:${ip}`,
    spotifyTokens: `${prefix}spotify:tokens`,
    spotifyRefreshLock: `${prefix}spotify:refresh_lock`,
    spotifyDevice: `${prefix}spotify:device`,
    spotifyNowPlaying: `${prefix}spotify:now_playing`,
  } as const
}

export const KEYS = buildKeys(keyPrefix())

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
  /**
   * Reserva un intento antes de comparar. Cada reserva es un miembro de un
   * sorted set con su propio vencimiento (score), así una abandonada vence sola
   * y liquidar tarde no toca la de otro. KEYS[1] = fallos, KEYS[2] = reservas;
   * ARGV = máximo, ms de vida, id, ahora (ms). Devuelve -1 si la ventana está
   * agotada, -2 si está llena de intentos en curso y 1 si reservó (o si ese id
   * ya estaba: un reintento de red no ocupa dos lugares). Un rechazo no
   * escribe nada, así que reintentar no prolonga reservas viejas.
   */
  reserveAttempt: `local now = tonumber(ARGV[4]) redis.call("ZREMRANGEBYSCORE", KEYS[2], "-inf", now) if redis.call("ZSCORE", KEYS[2], ARGV[3]) then return 1 end local failures = tonumber(redis.call("GET", KEYS[1]) or "0") local max = tonumber(ARGV[1]) if failures >= max then return -1 end if failures + redis.call("ZCARD", KEYS[2]) >= max then return -2 end redis.call("ZADD", KEYS[2], now + tonumber(ARGV[2]), ARGV[3]) if redis.call("PTTL", KEYS[2]) < tonumber(ARGV[2]) then redis.call("PEXPIRE", KEYS[2], ARGV[2]) end return 1`,
  /**
   * Cierra una reserva (KEYS como en reserveAttempt; ARGV = "fail" | "ok" |
   * "void", ventana en segundos, id, ahora en ms). Solo aplica el resultado si
   * la reserva sigue vigente: una ya cerrada (reintento), vencida o borrada por
   * una rotación no cuenta. Devuelve {aplicado (1/0), fallos de la ventana}.
   */
  settleAttempt: `local score = redis.call("ZSCORE", KEYS[2], ARGV[3]) if score then redis.call("ZREM", KEYS[2], ARGV[3]) end if not score or tonumber(score) <= tonumber(ARGV[4]) then return {0, tonumber(redis.call("GET", KEYS[1]) or "0")} end if ARGV[1] == "fail" then local count = redis.call("INCR", KEYS[1]) if redis.call("TTL", KEYS[1]) < 0 then redis.call("EXPIRE", KEYS[1], ARGV[2]) end return {1, count} end if ARGV[1] == "ok" then redis.call("DEL", KEYS[1]) end return {1, tonumber(redis.call("GET", KEYS[1]) or "0")}`,
  /** ¿Sigue vigente la reserva? (KEYS[1] = reservas; ARGV = id, ahora en ms) */
  reservationLive: `local score = redis.call("ZSCORE", KEYS[1], ARGV[1]) if score and tonumber(score) > tonumber(ARGV[2]) then return 1 end return 0`,
  /**
   * Rota el PIN en un solo paso: nunca se lee el PIN nuevo con el número
   * viejo. KEYS = pin, número de rotación, sesión, bloqueo, fallos globales;
   * ARGV[1] = PIN nuevo. Devuelve el número nuevo.
   */
  rotatePin: `redis.call("SET", KEYS[1], ARGV[1]) redis.call("DEL", KEYS[3], KEYS[4], KEYS[5]) return redis.call("INCR", KEYS[2])`,
} as const
