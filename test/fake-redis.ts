/**
 * Redis en memoria con el subconjunto de comandos que usa la app y la misma
 * (de)serialización automática que @upstash/redis: los valores no-string se
 * guardan como JSON y al leer se intenta JSON.parse.
 */
import { SCRIPTS } from "@/lib/redis"

type Entry = { value: string; expiresAt: number | null }

type SetOptions = {
  ex?: number
  px?: number
  nx?: boolean
  xx?: boolean
  keepTtl?: boolean
}

export class FakeRedis {
  private store = new Map<string, Entry>()

  private entry(key: string): Entry | undefined {
    const entry = this.store.get(key)
    if (entry && entry.expiresAt !== null && entry.expiresAt <= Date.now()) {
      this.store.delete(key)
      return undefined
    }
    return entry
  }

  private serialize(value: unknown): string {
    return typeof value === "string" ? value : JSON.stringify(value)
  }

  async mget<T extends unknown[] = unknown[]>(...keys: string[]): Promise<T> {
    return (await Promise.all(keys.map((key) => this.get(key)))) as T
  }

  async get<T = unknown>(key: string): Promise<T | null> {
    const entry = this.entry(key)
    if (!entry) return null
    try {
      return JSON.parse(entry.value) as T
    } catch {
      return entry.value as T
    }
  }

  async set(key: string, value: unknown, options: SetOptions = {}) {
    const existing = this.entry(key)
    if (options.nx && existing) return null
    if (options.xx && !existing) return null
    let expiresAt: number | null = null
    if (options.ex) expiresAt = Date.now() + options.ex * 1000
    else if (options.px) expiresAt = Date.now() + options.px
    else if (options.keepTtl && existing) expiresAt = existing.expiresAt
    this.store.set(key, { value: this.serialize(value), expiresAt })
    return "OK"
  }

  /** Reservas vigentes de un "sorted set" (ver reserveAttempt). */
  private members(key: string, now: number): Record<string, number> {
    const raw = this.entry(key)?.value
    const all = raw ? (JSON.parse(raw) as Record<string, number>) : {}
    return Object.fromEntries(
      Object.entries(all).filter(([, expiry]) => expiry > now)
    )
  }

  private saveMembers(key: string, members: Record<string, number>): void {
    const expiries = Object.values(members)
    if (expiries.length === 0) {
      this.store.delete(key)
      return
    }
    this.store.set(key, {
      value: JSON.stringify(members),
      expiresAt: Math.max(...expiries),
    })
  }

  /** INCRBY síncrono, para los scripts (conserva el TTL que haya). */
  private addSync(key: string, delta: number): number {
    const entry = this.entry(key)
    const next = Number(entry?.value ?? 0) + delta
    this.store.set(key, {
      value: String(next),
      expiresAt: entry?.expiresAt ?? null,
    })
    return next
  }

  async incr(key: string): Promise<number> {
    const entry = this.entry(key)
    const next = Number(entry?.value ?? 0) + 1
    this.store.set(key, {
      value: String(next),
      expiresAt: entry?.expiresAt ?? null,
    })
    return next
  }

  async expire(key: string, seconds: number): Promise<0 | 1> {
    const entry = this.entry(key)
    if (!entry) return 0
    entry.expiresAt = Date.now() + seconds * 1000
    return 1
  }

  async ttl(key: string): Promise<number> {
    const entry = this.entry(key)
    if (!entry) return -2
    if (entry.expiresAt === null) return -1
    return Math.ceil((entry.expiresAt - Date.now()) / 1000)
  }

  async exists(...keys: string[]): Promise<number> {
    return keys.filter((key) => this.entry(key)).length
  }

  async del(...keys: string[]): Promise<number> {
    let count = 0
    for (const key of keys) if (this.store.delete(key)) count++
    return count
  }

  /**
   * Los scripts de `SCRIPTS` (lib/redis.ts), reimplementados en JS. La versión
   * Lua real la prueban los tests de integración contra Redis.
   */
  async eval(
    script: string,
    keys: string[],
    args: unknown[]
  ): Promise<unknown> {
    const [key] = keys as [string]
    switch (script) {
      case SCRIPTS.releaseLock: {
        const entry = this.entry(key)
        if (entry?.value !== String(args[0])) return 0
        return this.del(key)
      }
      case SCRIPTS.saveSessionIfOwner: {
        const entry = this.entry(key)
        if (!entry || !entry.value.includes(String(args[0]))) return 0
        entry.value = String(args[1])
        return 1
      }
      case SCRIPTS.incrWindow: {
        const count = await this.incr(key)
        if ((await this.ttl(key)) < 0) await this.expire(key, Number(args[0]))
        return count
      }
      // Sin await: Redis corre el script entero sin intercalar otros pedidos.
      // Las reservas son un objeto JSON { id: vencimiento } en la clave.
      case SCRIPTS.reserveAttempt: {
        const [failuresKey, inflightKey] = keys as [string, string]
        const [max, ttlMs, id, now] = [
          Number(args[0]),
          Number(args[1]),
          String(args[2]),
          Number(args[3]),
        ]
        const members = this.members(inflightKey, now)
        if (id in members) return 1
        const failures = Number(this.entry(failuresKey)?.value ?? 0)
        if (failures >= max) return -1
        if (failures + Object.keys(members).length >= max) {
          this.saveMembers(inflightKey, members)
          return -2
        }
        members[id] = now + ttlMs
        this.saveMembers(inflightKey, members)
        return 1
      }
      case SCRIPTS.settleAttempt: {
        const [failuresKey, inflightKey] = keys as [string, string]
        const [outcome, windowSeconds, id, now] = [
          String(args[0]),
          Number(args[1]),
          String(args[2]),
          Number(args[3]),
        ]
        const members = this.members(inflightKey, -Infinity)
        const expiry = members[id]
        delete members[id]
        this.saveMembers(inflightKey, members)
        const failures = () => Number(this.entry(failuresKey)?.value ?? 0)
        if (expiry === undefined || expiry <= now) return [0, failures()]
        if (outcome === "fail") {
          const count = this.addSync(failuresKey, 1)
          const entry = this.entry(failuresKey)!
          entry.expiresAt ??= Date.now() + windowSeconds * 1000
          return [1, count]
        }
        if (outcome === "ok") this.store.delete(failuresKey)
        return [1, failures()]
      }
      case SCRIPTS.reservationLive: {
        const expiry = this.members(key, Number(args[1]))[String(args[0])]
        return expiry === undefined ? 0 : 1
      }
      case SCRIPTS.rotatePin: {
        const [pinKey, generationKey, ...cleared] = keys as [
          string,
          string,
          ...string[],
        ]
        this.store.set(pinKey, {
          value: this.serialize(String(args[0])),
          expiresAt: null,
        })
        for (const k of cleared) this.store.delete(k)
        return this.addSync(generationKey, 1)
      }
      default:
        throw new Error(`FakeRedis: script desconocido: ${script}`)
    }
  }

  /** SCAN de una sola pasada, con `match` de prefijo (`prefijo*`). */
  async scan(
    _cursor: string | number,
    options: { match?: string; count?: number } = {}
  ): Promise<[string, string[]]> {
    const prefix = options.match?.replace(/\*$/, "") ?? ""
    const keys = [...this.store.keys()].filter(
      (key) => this.entry(key) && key.startsWith(prefix)
    )
    return ["0", keys]
  }

  /** Claves vivas (para afirmar que algo no escribió nada). */
  size(): number {
    for (const key of [...this.store.keys()]) this.entry(key)
    return this.store.size
  }

  /** Escribe el valor crudo, como lo dejaría otra herramienta. */
  rawSet(key: string, value: string) {
    this.store.set(key, { value, expiresAt: null })
  }
}
