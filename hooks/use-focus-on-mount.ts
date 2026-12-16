"use client"

import { useEffect, useRef } from "react"

/**
 * Al cambiar de vista (PIN → turno, turno → PIN) el botón que tenía el foco
 * desaparece y el foco cae en <body>: lo lleva al título de la vista nueva,
 * para que el teclado y el lector de pantalla sigan desde ahí.
 */
export function useFocusOnMount<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (document.activeElement === document.body) {
      ref.current?.focus({ preventScroll: true })
    }
  }, [])
  return ref
}
