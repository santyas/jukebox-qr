import "server-only"

import { randomInt, randomUUID, timingSafeEqual } from "node:crypto"

import { getConfig } from "@/lib/config"
import { onGlobalLockout } from "@/lib/notify"
import {
  clearFailures,
  getFailureCount,
  registerFailure,
  secondsUntilReset,
} from "@/lib/rate-limit"
import { getRedis, KEYS } from "@/lib/redis"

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
 * PIN nuevo: expulsa la sesión activa y levanta el bloqueo global
 * (el PIN anterior quedó expuesto o ya no corresponde).
 */
export async function regeneratePin(): Promise<string> {
  const redis = getRedis()
  const pin = generatePin(await getPin())
  await redis.set(KEYS.pin, pin)
  await redis.del(KEYS.activeSession, KEYS.locked, KEYS.pinFailuresGlobal)
  return pin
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

const LOCK_TTL_MS = 8000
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
    if ((await redis.get(KEYS.sessionLock)) === token) {
      await redis.del(KEYS.sessionLock)
    }
  }
}

export async function getActiveSession(): Promise<ActiveSession | null> {
  return (await getRedis().get<ActiveSession>(KEYS.activeSession)) ?? null
}

/** Crea una sesión nueva y desplaza a la anterior. */
export async function startSession(): Promise<string> {
  const sessionId = randomUUID()
  const session: ActiveSession = {
    sessionId,
    changesCount: 0,
    lastChangeAt: null,
  }
  await withSessionLock(() =>
    getRedis().set(KEYS.activeSession, session, {
      ex: getConfig().GUEST_SESSION_MINUTES * 60,
    })
  )
  return sessionId
}

/**
 * Guarda la sesión conservando su TTL. Con `xx`, si la sesión fue expulsada
 * o venció mientras tanto, no se vuelve a crear.
 */
export async function saveSessionKeepingTtl(
  session: ActiveSession
): Promise<boolean> {
  const result = await getRedis().set(KEYS.activeSession, session, {
    xx: true,
    keepTtl: true,
  })
  return result === "OK"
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
    secondsLeft,
    changesLeft: Math.max(0, maxChanges - session.changesCount),
    maxChanges,
    cooldownSeconds: cooldownRemaining(session),
  }
}

// ---------- Intentos de PIN ----------

export type PinAttemptResult =
  | { ok: true; sessionId: string }
  | { ok: false; reason: "disabled" | "locked" | "not_configured" }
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

  const ipKey = KEYS.pinFailuresIp(ip)
  if ((await getFailureCount(ipKey)) >= config.PIN_MAX_FAILURES_PER_IP) {
    return {
      ok: false,
      reason: "rate_limited",
      retryAfter: await secondsUntilReset(ipKey),
    }
  }

  const pin = await getPin()
  if (!pin) return { ok: false, reason: "not_configured" }

  if (pinMatches(candidate, pin)) {
    await clearFailures(ipKey)
    return { ok: true, sessionId: await startSession() }
  }

  const windowSeconds = config.PIN_FAILURE_WINDOW_MINUTES * 60
  const [ipFailures, globalFailures] = await Promise.all([
    registerFailure(ipKey, windowSeconds),
    registerFailure(KEYS.pinFailuresGlobal, windowSeconds),
  ])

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

  if (ipFailures >= config.PIN_MAX_FAILURES_PER_IP) {
    return {
      ok: false,
      reason: "rate_limited",
      retryAfter: await secondsUntilReset(ipKey),
    }
  }
  return {
    ok: false,
    reason: "wrong_pin",
    attemptsLeft: config.PIN_MAX_FAILURES_PER_IP - ipFailures,
  }
}
