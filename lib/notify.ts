import "server-only"

export type LockoutEvent = {
  failures: number
  lockedAt: number
}

/**
 * Punto de extensión para avisar al dueño cuando salta el bloqueo global.
 * Hoy solo deja registro en los logs de Vercel. Ver "Próximos pasos" en el README
 * para conectarlo a email o Telegram.
 */
export async function onGlobalLockout(event: LockoutEvent): Promise<void> {
  console.warn(
    `[jukebox] Bloqueo global: ${event.failures} PIN fallidos. ` +
      `Generá un PIN nuevo desde /admin para reactivar el servicio.`
  )
}
