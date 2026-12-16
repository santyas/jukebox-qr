import type { GuestStatus } from "@/lib/jukebox"

/**
 * Lo que muestra la pantalla del pasajero. `at`: cuándo llegó el estado (los
 * relojes se calculan desde ahí). `view`: sube cada vez que cambia la vista
 * (teclado, turno, apagado): una respuesta pedida en otra vista llegó tarde y
 * no se aplica.
 */
export type GuestSnapshot = { status: GuestStatus; at: number; view: number }

export function initialSnapshot(
  status: GuestStatus,
  at: number
): GuestSnapshot {
  return { status, at, view: 0 }
}

/** Aplica un estado nuevo; si viene de otra vista (`fromView`), lo descarta. */
export function nextSnapshot(
  current: GuestSnapshot,
  status: GuestStatus,
  at: number,
  fromView?: number
): GuestSnapshot {
  if (fromView !== undefined && fromView !== current.view) return current
  // Otra vista: cambió la pantalla, o el turno cambió de titular sin pasar
  // por el teclado (otra pestaña con la misma cookie).
  const sameView =
    status.state === current.status.state &&
    (status.state !== "active" ||
      current.status.state !== "active" ||
      status.turn === current.status.turn)
  const view = sameView ? current.view : current.view + 1
  return { status, at, view }
}

/** Un 409 del turno vigente: sin cambios de playlist, con el mismo reloj. */
export function exhaust(
  current: GuestSnapshot,
  fromView: number
): GuestSnapshot {
  if (fromView !== current.view || current.status.state !== "active") {
    return current
  }
  return { ...current, status: { ...current.status, changesLeft: 0 } }
}
