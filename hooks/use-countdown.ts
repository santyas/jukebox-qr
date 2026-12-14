"use client"

import { useEffect, useState } from "react"

/**
 * Segundos que faltan hasta `deadline` (epoch ms), actualizado cada segundo.
 * Llama a `onDone` una vez cuando llega a cero.
 */
export function useCountdown(deadline: number | null, onDone?: () => void) {
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (deadline === null) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [deadline])

  const remaining =
    deadline === null ? 0 : Math.max(0, Math.ceil((deadline - now) / 1000))

  useEffect(() => {
    if (deadline !== null && remaining === 0) onDone?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deadline, remaining === 0])

  return remaining
}

export function formatClock(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, "0")}`
}
