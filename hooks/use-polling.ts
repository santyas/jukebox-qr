"use client"

import { useEffect, useRef } from "react"

/**
 * Ejecuta `callback` cada `intervalMs` mientras la pestaña está visible.
 * Al volver a la pestaña, lo ejecuta enseguida.
 */
export function usePolling(callback: () => void, intervalMs: number) {
  const saved = useRef(callback)

  useEffect(() => {
    saved.current = callback
  }, [callback])

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined

    const start = () => {
      stop()
      timer = setInterval(() => saved.current(), intervalMs)
    }
    const stop = () => {
      if (timer) clearInterval(timer)
      timer = undefined
    }
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        saved.current()
        start()
      } else {
        stop()
      }
    }

    if (document.visibilityState === "visible") start()
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      stop()
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [intervalMs])
}
