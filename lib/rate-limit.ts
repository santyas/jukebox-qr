import "server-only"

import { randomUUID } from "node:crypto"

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

/** Cuánto puede tardar un intento entre reservar y cerrar (si muere, vence solo). */
const INFLIGHT_TTL_MS = 30_000

// Sufijo nuevo: el formato anterior (`:inflight`, un contador) vence solo y
// no choca con el sorted set si conviven dos versiones del código.
const inflightKey = (key: string) => `${key}:reservations`

export type Reservation =
  | { status: "reserved"; id: string }
  | { status: "limited" }
  | { status: "busy" }

/**
 * Reserva un intento ANTES de comparar: con pedidos simultáneos, los fallos
 * confirmados más los intentos en curso nunca pasan de `max`. Si la ventana ya
 * está agotada devuelve "limited"; si se llenó con intentos en curso, "busy"
 * (no es un bloqueo: se reintenta en segundos).
 */
export async function reserveAttempt(
  key: string,
  max: number,
  { ttlMs = INFLIGHT_TTL_MS }: { ttlMs?: number } = {}
): Promise<Reservation> {
  const id = randomUUID()
  const startedAt = Date.now()
  const result = Number(
    await getRedis().eval(
      SCRIPTS.reserveAttempt,
      [key, inflightKey(key)],
      [max, ttlMs, id, Date.now()]
    )
  )
  if (result === -1) return { status: "limited" }
  if (result === -2) return { status: "busy" }
  // Si la respuesta tardó, la reserva puede vencer antes de que se registre
  // el resultado: no se compara y se libera el lugar.
  if (Date.now() - startedAt > ttlMs / 2) {
    await settleAttempt(key, id, "void", 0).catch(() => undefined)
    return { status: "busy" }
  }
  return { status: "reserved", id }
}

/**
 * Cierra la reserva `id`: "fail" suma un fallo a la ventana, "ok" la limpia y
 * "void" solo libera el lugar (no hubo una comparación que cuente, por ejemplo
 * porque el PIN rotó mientras esperaba). Si la reserva ya no está vigente, no
 * aplica nada (`applied: false`). Devuelve también los fallos de la ventana.
 */
export async function settleAttempt(
  key: string,
  id: string,
  outcome: "fail" | "ok" | "void",
  windowSeconds: number
): Promise<{ applied: boolean; failures: number }> {
  const [applied, failures] = (await getRedis().eval(
    SCRIPTS.settleAttempt,
    [key, inflightKey(key)],
    [outcome, windowSeconds, id, Date.now()]
  )) as [number, number]
  return { applied: Number(applied) === 1, failures: Number(failures) }
}

/** ¿La reserva `id` sigue vigente? Se mira justo antes de admitir un turno. */
export async function isReservationLive(
  key: string,
  id: string
): Promise<boolean> {
  const live = await getRedis().eval(
    SCRIPTS.reservationLive,
    [inflightKey(key)],
    [id, Date.now()]
  )
  return Number(live) === 1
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
