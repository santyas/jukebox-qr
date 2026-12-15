import "server-only"

import { createHash, randomInt, randomUUID, timingSafeEqual } from "node:crypto"

import { getConfig } from "@/lib/config"
import { logWarning } from "@/lib/log"
import { onGlobalLockout } from "@/lib/notify"
import {
  clearFailuresByPrefix,
  getFailureCount,
  registerFailure,
  isReservationLive,
  reserveAttempt,
  secondsUntilReset,
  settleAttempt,
} from "@/lib/rate-limit"
import { getRedis, KEYS, SCRIPTS } from "@/lib/redis"

export type ActiveSession = {
  sessionId: string
  changesCount: number
  lastChangeAt: number | null
}

export type LockState = {
  lockedAt: number
  failures: number
}

export type GuestStatus =
  | { state: "disabled" }
  | { state: "locked" }
  | { state: "needs_pin" }
  | {
      state: "active"
      /** Identificador opaco del turno (no es el id de sesión). */
      turn: string
      secondsLeft: number
      changesLeft: number
      maxChanges: number
      cooldownSeconds: number
    }

export class BusyError extends Error {
  constructor() {
    super("El jukebox está ocupado, probá de nuevo")
  }
}

// ---------- PIN ----------

function normalizePin(value: unknown): string | null {
  if (value === null || value === undefined) return null
  // Upstash deserializa "123" como número: se vuelve a texto con ceros.
  return String(value).padStart(3, "0")
}

export async function getPin(): Promise<string | null> {
  return normalizePin(await getRedis().get(KEYS.pin))
}

export function generatePin(previous: string | null = null): string {
  let pin: string
  do {
    pin = String(randomInt(0, 1000)).padStart(3, "0")
  } while (pin === previous)
  return pin
}

/** Devuelve el PIN actual y crea uno si todavía no existe. */
export async function ensurePin(): Promise<string> {
  const current = await getPin()
  if (current) return current
  const pin = generatePin()
  await getRedis().set(KEYS.pin, pin, { nx: true })
  return (await getPin()) ?? pin
}

/**
 * PIN nuevo: expulsa la sesión activa, levanta el bloqueo global y libera las
 * IPs que habían agotado sus intentos (el PIN anterior quedó expuesto o ya no
 * corresponde). Se hace dentro del lock de sesión, así que un ingreso que
 * estaba esperando vuelve a comparar contra el PIN nuevo.
 */
/**
 * PIN y número de rotación leídos juntos (un solo MGET): por separado, una
 * rotación en el medio daría un PIN viejo con un número nuevo.
 */
export async function getPinWithGeneration(): Promise<{
  pin: string
  generation: number
}> {
  const fallback = await ensurePin()
  const [pin, generation] = await getRedis().mget<[unknown, unknown]>(
    KEYS.pin,
    KEYS.pinGeneration
  )
  return {
    pin: normalizePin(pin) ?? fallback,
    generation: Number(generation ?? 0),
  }
}

/** Número de la rotación vigente (0 si el PIN nunca se rotó). */
export async function getPinGeneration(): Promise<number> {
  return Number((await getRedis().get(KEYS.pinGeneration)) ?? 0)
}

/** Rota el PIN y devuelve el nuevo con su número de rotación. */
export async function rotatePin(): Promise<{
  pin: string
  generation: number
}> {
  const redis = getRedis()
  const pin = generatePin(await getPin())
  const generation = await withSessionLock(async () =>
    Number(
      await redis.eval(
        SCRIPTS.rotatePin,
        [
          KEYS.pin,
          KEYS.pinGeneration,
          KEYS.activeSession,
          KEYS.locked,
          KEYS.pinFailuresGlobal,
        ],
        [pin]
      )
    )
  )
  await clearFailuresByPrefix(KEYS.pinFailuresIpPrefix)
  return { pin, generation }
}

export async function regeneratePin(): Promise<string> {
  return (await rotatePin()).pin
}

function pinMatches(candidate: string, actual: string): boolean {
  const a = Buffer.from(candidate)
  const b = Buffer.from(actual)
  return a.length === b.length && timingSafeEqual(a, b)
}

// ---------- Encendido y bloqueo ----------

export async function isEnabled(): Promise<boolean> {
  const value = await getRedis().get(KEYS.enabled)
  // Sin valor guardado, el jukebox arranca encendido.
  return value !== false && value !== "false" && value !== 0 && value !== "0"
}

export async function setEnabled(enabled: boolean): Promise<void> {
  await getRedis().set(KEYS.enabled, enabled)
}

export async function getLock(): Promise<LockState | null> {
  return (await getRedis().get<LockState>(KEYS.locked)) ?? null
}

// ---------- Sesión única ----------

// Más largo que el peor caso de una acción con Spotify (renovar el token y
// reproducir, con reintento en otro dispositivo, todo con timeout). Aun si se
// excede, la sesión solo la guarda su titular (saveSessionKeepingTtl).
const LOCK_TTL_MS = 30_000
const LOCK_RETRY_MS = 150
const LOCK_MAX_WAIT_MS = 5000

/**
 * Serializa las escrituras de `jukebox:active_session` (login con PIN y
 * cambios de playlist) para que un login nuevo no sea pisado por la
 * actualización de un cambio en curso, ni dos toques pasen el cooldown.
 */
export async function withSessionLock<T>(fn: () => Promise<T>): Promise<T> {
  const redis = getRedis()
  const token = randomUUID()
  const deadline = Date.now() + LOCK_MAX_WAIT_MS
  for (;;) {
    const acquired = await redis.set(KEYS.sessionLock, token, {
      nx: true,
      px: LOCK_TTL_MS,
    })
    if (acquired === "OK") break
    if (Date.now() > deadline) throw new BusyError()
    await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS))
  }
  try {
    return await fn()
  } finally {
    // Atómico: si el lock venció y lo tomó otro, no se le borra. Si falla, el
    // lock vence solo (LOCK_TTL_MS) y lo ya hecho no se informa como error.
    await redis
      .eval(SCRIPTS.releaseLock, [KEYS.sessionLock], [token])
      .catch((error: unknown) => logWarning("Liberar el lock", error))
  }
}

export async function getActiveSession(): Promise<ActiveSession | null> {
  return (await getRedis().get<ActiveSession>(KEYS.activeSession)) ?? null
}

/** Crea una sesión nueva y desplaza a la anterior. */
export async function startSession(): Promise<string> {
  const result = await startSessionIf(async () => null)
  return result.sessionId!
}

/**
 * Como `startSession`, pero `admit` se evalúa dentro del lock y puede
 * rechazar el ingreso con un motivo (por ejemplo, el dueño rotó el PIN o
 * apagó el jukebox mientras el pedido esperaba el lock).
 */
export async function startSessionIf<Reason extends string>(
  admit: () => Promise<Reason | null>
): Promise<
  | { sessionId: string; rejected?: never }
  | { sessionId?: never; rejected: Reason }
> {
  return withSessionLock(async () => {
    const rejected = await admit()
    if (rejected) return { rejected }
    const sessionId = randomUUID()
    const session: ActiveSession = {
      sessionId,
      changesCount: 0,
      lastChangeAt: null,
    }
    await getRedis().set(KEYS.activeSession, session, {
      ex: getConfig().GUEST_SESSION_MINUTES * 60,
    })
    return { sessionId }
  })
}

/**
 * Guarda la sesión conservando su TTL, solo si la clave sigue siendo de ese
 * turno: si lo expulsaron, venció o ya entró otro pasajero, no se toca nada.
 * Es atómico (compare-and-set en Lua).
 */
export async function saveSessionKeepingTtl(
  session: ActiveSession
): Promise<boolean> {
  const saved = await getRedis().eval(
    SCRIPTS.saveSessionIfOwner,
    [KEYS.activeSession],
    [`"sessionId":"${session.sessionId}"`, JSON.stringify(session)]
  )
  return Number(saved) === 1
}

export async function kickSession(): Promise<void> {
  await getRedis().del(KEYS.activeSession)
}

export async function getSessionSecondsLeft(): Promise<number> {
  return Math.max(0, await getRedis().ttl(KEYS.activeSession))
}

export function cooldownRemaining(
  session: ActiveSession,
  now = Date.now()
): number {
  if (session.lastChangeAt === null) return 0
  const elapsed = now - session.lastChangeAt
  const cooldownMs = getConfig().CHANGE_COOLDOWN_SECONDS * 1000
  return Math.max(0, Math.ceil((cooldownMs - elapsed) / 1000))
}

/**
 * Identificador del turno para la pantalla: distingue un turno de otro sin
 * exponer el id de sesión (que es la credencial de la cookie).
 */
function turnId(sessionId: string): string {
  return createHash("sha256")
    .update(`jukebox-turn:${sessionId}`)
    .digest("base64url")
    .slice(0, 16)
}

export async function getGuestStatus(
  sessionId: string | null
): Promise<GuestStatus> {
  const [lock, enabled] = await Promise.all([getLock(), isEnabled()])
  if (lock) return { state: "locked" }
  if (!enabled) return { state: "disabled" }
  if (!sessionId) return { state: "needs_pin" }

  const [session, secondsLeft] = await Promise.all([
    getActiveSession(),
    getSessionSecondsLeft(),
  ])
  if (!session || session.sessionId !== sessionId || secondsLeft <= 0) {
    return { state: "needs_pin" }
  }
  const maxChanges = getConfig().MAX_CHANGES_PER_SESSION
  return {
    state: "active",
    turn: turnId(session.sessionId),
    secondsLeft,
    changesLeft: Math.max(0, maxChanges - session.changesCount),
    maxChanges,
    cooldownSeconds: cooldownRemaining(session),
  }
}

// ---------- Intentos de PIN ----------

/**
 * Segundos que le faltan a una IP para volver a probar el PIN (0 si puede).
 * El poll del teclado lo usa para destrabarse cuando el dueño rota el PIN.
 */
export async function pinRetryAfter(ip: string): Promise<number> {
  const key = KEYS.pinFailuresIp(ip)
  if ((await getFailureCount(key)) < getConfig().PIN_MAX_FAILURES_PER_IP) {
    return 0
  }
  return secondsUntilReset(key)
}

export type PinAttemptResult =
  | { ok: true; sessionId: string }
  | { ok: false; reason: "disabled" | "locked" | "not_configured" | "busy" }
  | { ok: false; reason: "rate_limited"; retryAfter: number }
  | { ok: false; reason: "wrong_pin"; attemptsLeft: number }

export async function attemptPin(
  ip: string,
  candidate: string
): Promise<PinAttemptResult> {
  const config = getConfig()
  const [lock, enabled] = await Promise.all([getLock(), isEnabled()])
  if (lock) return { ok: false, reason: "locked" }
  if (!enabled) return { ok: false, reason: "disabled" }

  const pin = await getPin()
  if (!pin) return { ok: false, reason: "not_configured" }

  const ipKey = KEYS.pinFailuresIp(ip)
  const windowSeconds = config.PIN_FAILURE_WINDOW_MINUTES * 60
  const rateLimited = async (): Promise<PinAttemptResult> => ({
    ok: false,
    reason: "rate_limited",
    retryAfter: await secondsUntilReset(ipKey),
  })
  // El intento reserva su lugar ANTES de comparar: con pedidos simultáneos,
  // una IP no compara más PINs que su límite. Un acierto o un rechazo que no
  // fue culpa del PIN libera la reserva sin contar como fallo.
  const reservation = await reserveAttempt(
    ipKey,
    config.PIN_MAX_FAILURES_PER_IP
  )
  if (reservation.status === "limited") return rateLimited()
  if (reservation.status === "busy") return { ok: false, reason: "busy" }

  if (pinMatches(candidate, pin)) {
    let outcome: "ok" | "void" = "void"
    try {
      // Se vuelve a mirar dentro del lock: el dueño pudo rotar el PIN, apagar
      // o bloquear mientras este pedido esperaba.
      const result = await startSessionIf(async () => {
        if (await getLock()) return "locked" as const
        if (!(await isEnabled())) return "disabled" as const
        // Si la reserva venció mientras esperaba, el intento ya no tiene cupo.
        if (!(await isReservationLive(ipKey, reservation.id))) {
          return "busy" as const
        }
        const current = await getPin()
        return current && pinMatches(candidate, current)
          ? null
          : ("wrong_pin" as const)
      })
      if (result.sessionId) {
        outcome = "ok"
        return { ok: true, sessionId: result.sessionId }
      }
      if (result.rejected === "wrong_pin") {
        // Era el PIN de antes de rotar: no cuenta como fallo de esta IP.
        const failures = await getFailureCount(ipKey)
        return {
          ok: false,
          reason: "wrong_pin",
          attemptsLeft: Math.max(1, config.PIN_MAX_FAILURES_PER_IP - failures),
        }
      }
      return { ok: false, reason: result.rejected! }
    } finally {
      // Si falla, la reserva vence sola: no se pierde un turno ya creado.
      await settleAttempt(ipKey, reservation.id, outcome, windowSeconds).catch(
        (error: unknown) => logWarning("Cerrar la reserva del PIN", error)
      )
    }
  }

  const settled = await settleAttempt(
    ipKey,
    reservation.id,
    "fail",
    windowSeconds
  )
  // La reserva venció antes de registrar el fallo: no se informa un resultado
  // que no quedó contado, ni suma al bloqueo global.
  if (!settled.applied) return { ok: false, reason: "busy" }
  const attempt = settled.failures
  const globalFailures = await registerFailure(
    KEYS.pinFailuresGlobal,
    windowSeconds
  )
  if (globalFailures >= config.GLOBAL_LOCKOUT_THRESHOLD) {
    const lockState: LockState = {
      lockedAt: Date.now(),
      failures: globalFailures,
    }
    // NX: se avisa una sola vez aunque sigan llegando intentos.
    const created = await getRedis().set(KEYS.locked, lockState, { nx: true })
    await getRedis().del(KEYS.activeSession)
    if (created === "OK") await onGlobalLockout(lockState)
    return { ok: false, reason: "locked" }
  }

  if (attempt >= config.PIN_MAX_FAILURES_PER_IP) return rateLimited()
  return {
    ok: false,
    reason: "wrong_pin",
    attemptsLeft: config.PIN_MAX_FAILURES_PER_IP - attempt,
  }
}
