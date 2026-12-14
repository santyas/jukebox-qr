import "server-only"

import { getRedis } from "@/lib/redis"

/** Cantidad de fallos registrados en la ventana actual. */
export async function getFailureCount(key: string): Promise<number> {
  const value = await getRedis().get<number>(key)
  return Number(value ?? 0)
}

/**
 * Suma un fallo a una ventana fija. El primer fallo crea la key con TTL;
 * INCR conserva ese TTL, así que la ventana no se reinicia con cada fallo.
 */
export async function registerFailure(
  key: string,
  windowSeconds: number
): Promise<number> {
  const redis = getRedis()
  await redis.set(key, 0, { nx: true, ex: windowSeconds })
  const count = await redis.incr(key)
  if (count === 1) {
    // Por si la key venció entre el SET y el INCR.
    await redis.expire(key, windowSeconds)
  }
  return count
}

/** Segundos hasta que se libera la ventana (mínimo 1). */
export async function secondsUntilReset(key: string): Promise<number> {
  const ttl = await getRedis().ttl(key)
  return Math.max(1, ttl)
}

export async function clearFailures(key: string): Promise<void> {
  await getRedis().del(key)
}
