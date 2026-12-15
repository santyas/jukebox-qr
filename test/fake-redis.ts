/**
 * Redis en memoria con el subconjunto de comandos que usa la app y la misma
 * (de)serialización automática que @upstash/redis: los valores no-string se
 * guardan como JSON y al leer se intenta JSON.parse.
 */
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

  /** Escribe el valor crudo, como lo dejaría otra herramienta. */
  /** Claves vivas (para afirmar que algo no escribió nada). */
  size(): number {
    for (const key of [...this.store.keys()]) this.entry(key)
    return this.store.size
  }

  rawSet(key: string, value: string) {
    this.store.set(key, { value, expiresAt: null })
  }
}
