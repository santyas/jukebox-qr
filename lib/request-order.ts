type Ticket = { read: number; writes: number }

/**
 * Decide si la respuesta de una lectura (un poll) todavía vale. No vale si
 * después de empezarla terminó una escritura (un login, un cambio, un PIN
 * nuevo) o si ya se aplicó una lectura que empezó después. Una lectura nueva
 * en vuelo no invalida a la anterior: con mala señal, si cada poll tarda más
 * que el intervalo, cada respuesta igual se aplica cuando llega.
 */
export class RequestOrder {
  private reads = 0
  private writes = 0
  private lastApplied = 0

  /** Marca el inicio de una lectura; devuelve su ticket. */
  beginRead(): Ticket {
    this.reads += 1
    return { read: this.reads, writes: this.writes }
  }

  /** Registra una escritura que ya cambió el estado. */
  wrote(): void {
    this.writes += 1
  }

  /** Marca el momento actual, para preguntar después con `appliedAfter`. */
  mark(): number {
    return this.reads
  }

  /** ¿Se aplicó alguna lectura que empezó después de la marca? */
  appliedAfter(mark: number): boolean {
    return this.lastApplied > mark
  }

  isFresh(ticket: Ticket): boolean {
    return ticket.writes === this.writes && ticket.read > this.lastApplied
  }

  /** Si la lectura vale, la registra como la última aplicada. */
  accept(ticket: Ticket): boolean {
    if (!this.isFresh(ticket)) return false
    this.lastApplied = ticket.read
    return true
  }
}
