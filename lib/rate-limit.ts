import "server-only"

import { getRedis, SCRIPTS } from "@/lib/redis"

/** Cantidad de fallos registrados en la ventana actual. */
export async function getFailureCount(key: string): Promise<number> {
  const value = await getRedis().get<number>(key)
  return Number(value ?? 0)
}

/**
 * Suma un fallo a una ventana fija y devuelve el total. El primer fallo le
 * pone el TTL y los siguientes lo conservan, así que la ventana no se reinicia.
 * Es un solo script atómico: no queda un contador sin vencimiento si el pedido
 * se corta en el medio.
 */
export async function registerFailure(
  key: string,
  windowSeconds: number
): Promise<number> {
  return Number(
    await getRedis().eval(SCRIPTS.incrWindow, [key], [windowSeconds])
  )
}

/** Segundos hasta que se libera la ventana (mínimo 1). */
export async function secondsUntilReset(key: string): Promise<number> {
  const ttl = await getRedis().ttl(key)
  return Math.max(1, ttl)
}

export async function clearFailures(key: string): Promise<void> {
  await getRedis().del(key)
}

/** Borra todas las ventanas que empiezan con `prefix` (por ejemplo, todas las IPs). */
export async function clearFailuresByPrefix(prefix: string): Promise<void> {
  const redis = getRedis()
  let cursor: string | number = "0"
  do {
    const [next, keys]: [string | number, string[]] = await redis.scan(cursor, {
      match: `${prefix}*`,
      count: 100,
    })
    if (keys.length > 0) await redis.del(...keys)
    cursor = next
  } while (String(cursor) !== "0")
}
