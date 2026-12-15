/**
 * Decide si la respuesta de una lectura (un poll) todavía vale. No vale si
 * después de empezarla arrancó otra lectura o terminó una escritura (un login,
 * un cambio, un PIN nuevo): con mala señal, un poll viejo que llega tarde no
 * puede deshacer lo que el usuario acaba de ver.
 */
export class RequestOrder {
  private reads = 0
  private writes = 0

  /** Marca el inicio de una lectura; devuelve su ticket. */
  beginRead(): { read: number; writes: number } {
    this.reads += 1
    return { read: this.reads, writes: this.writes }
  }

  /** Registra una escritura que ya cambió el estado. */
  wrote(): void {
    this.writes += 1
  }

  isFresh(ticket: { read: number; writes: number }): boolean {
    return ticket.read === this.reads && ticket.writes === this.writes
  }
}
