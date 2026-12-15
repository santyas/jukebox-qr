"use client"

import { useEffect, useState } from "react"

/** Una cuenta regresiva: cuándo se calculó (`start`) y cuándo termina (`end`), en epoch ms. */
export type CountdownWindow = { start: number; end: number }

/**
 * Segundos que faltan hasta `window.end`, actualizado cada segundo.
 * Llama a `onDone` una vez cuando llega a cero.
 *
 * El reloj interno se congela mientras no hay cuenta activa; por eso nunca se
 * usa una hora anterior a `window.start` (si no, una cuenta nueva arrancaría
 * mostrando de más hasta el primer tic).
 */
export function useCountdown(
  window: CountdownWindow | null,
  onDone?: () => void
) {
  const start = window?.start ?? null
  const end = window?.end ?? null
  const [tick, setTick] = useState(() => Date.now())

  useEffect(() => {
    if (end === null) return
    const timer = setInterval(() => setTick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [start, end])

  const now = start === null ? tick : Math.max(tick, start)
  const remaining =
    end === null ? 0 : Math.max(0, Math.ceil((end - now) / 1000))

  useEffect(() => {
    if (end !== null && remaining === 0) onDone?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [end, remaining === 0])

  return remaining
}

export function formatClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}
