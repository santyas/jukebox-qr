"use client"

import { Delete, Loader2 } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Brand } from "@/components/jukebox/brand"
import { Button } from "@/components/ui/button"
import { useFocusOnMount } from "@/hooks/use-focus-on-mount"
import {
  formatClock,
  useCountdown,
  type CountdownWindow,
} from "@/hooks/use-countdown"
import type { GuestStatus } from "@/lib/jukebox"
import { cn } from "@/lib/utils"

const PIN_LENGTH = 3
const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9"] as const

/** Lo que informó un poll: segundos de espera de esta IP y cuándo salió. */
export type PinGate = { retryAfter: number; startedAt: number }

type Props = {
  notice: string | null
  gate: PinGate | null
  onSuccess: (status: GuestStatus) => void
  onUnavailable: (reason?: string) => void
}

export function PinPad({ notice, gate, onSuccess, onUnavailable }: Props) {
  const [digits, setDigits] = useState("")
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [blockedUntil, setBlockedUntil] = useState<CountdownWindow | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const blockedFor = useCountdown(blockedUntil, () => {
    setBlockedUntil(null)
    setError(null)
    setInfo("Ya podés probar de nuevo.")
  })
  // El dueño rotó el PIN (que libera las IPs): un poll posterior al bloqueo
  // dice que ya se puede probar, sin esperar a que termine la cuenta local.
  const released =
    blockedUntil !== null &&
    gate !== null &&
    gate.startedAt > blockedUntil.start &&
    gate.retryAfter === 0
  const blocked = blockedUntil !== null && blockedFor > 0 && !released
  const headingRef = useFocusOnMount<HTMLHeadingElement>()

  const submit = useCallback(
    async (pin: string) => {
      setPending(true)
      setError(null)
      try {
        const response = await fetch("/api/auth-pin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ pin }),
        })
        const data = await response.json().catch(() => ({}))
        if (response.ok) {
          onSuccess(data.status)
          return
        }
        if (response.status === 401) {
          setError(
            data.attemptsLeft === 1
              ? "PIN incorrecto. Te queda 1 intento."
              : `PIN incorrecto. Te quedan ${data.attemptsLeft} intentos.`
          )
        } else if (response.status === 429) {
          const now = Date.now()
          setBlockedUntil({
            start: now,
            end: now + (data.retryAfter ?? 60) * 1000,
          })
          setError("Demasiados intentos. Esperá unos minutos.")
        } else if (
          response.status === 503 &&
          data.reason === "not_configured"
        ) {
          setError("El jukebox todavía no está listo. Avisale al conductor.")
        } else if (response.status === 503 && data.reason === "busy") {
          setError("Hay mucha gente entrando a la vez. Probá de nuevo.")
        } else if (response.status === 503) {
          onUnavailable(data.reason)
        } else {
          setError("No pudimos verificar el PIN. Probá de nuevo.")
        }
      } catch {
        setError("Sin conexión. Revisá los datos móviles.")
      } finally {
        setDigits("")
        setPending(false)
      }
    },
    [onSuccess, onUnavailable]
  )

  const press = useCallback(
    (key: string) => {
      if (pending || blocked || digits.length >= PIN_LENGTH) return
      // La liberación se consume una vez: el reloj viejo deja de correr y no
      // borra después el feedback de los intentos nuevos.
      if (released) setBlockedUntil(null)
      setError(null)
      setInfo(null)
      const next = digits + key
      setDigits(next)
      if (next.length === PIN_LENGTH) void submit(next)
    },
    [digits, pending, blocked, released, submit]
  )

  const erase = useCallback(() => {
    if (!pending) setDigits((current) => current.slice(0, -1))
  }, [pending])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (/^\d$/.test(event.key)) press(event.key)
      else if (event.key === "Backspace") erase()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [press, erase])

  const keyClass =
    "h-16 rounded-2xl text-2xl font-semibold tabular-nums active:scale-95"

  return (
    <main className="mx-auto flex min-h-svh max-w-sm flex-col justify-between gap-8 px-6 pt-10 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <header className="space-y-6">
        <Brand />
        <div className="space-y-2">
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="text-3xl font-bold tracking-tight outline-none"
          >
            Elegí la música
          </h1>
          <p className="text-muted-foreground">
            Ingresá el PIN de 3 números que está junto al código QR.
          </p>
        </div>
        {notice && (
          <p className="rounded-xl bg-secondary px-4 py-3 text-sm text-secondary-foreground">
            {notice}
          </p>
        )}
      </header>

      <div className="space-y-4">
        <div
          className="flex justify-center gap-3"
          aria-label={`PIN: ${digits.length} de ${PIN_LENGTH} números`}
          aria-live="polite"
        >
          {Array.from({ length: PIN_LENGTH }, (_, index) => (
            <div
              key={index}
              className={cn(
                "flex size-16 items-center justify-center rounded-2xl border-2 text-3xl font-bold transition-colors",
                index < digits.length
                  ? "border-primary bg-primary/15"
                  : "border-border bg-card",
                error && "border-destructive"
              )}
            >
              {index < digits.length ? "•" : ""}
            </div>
          ))}
        </div>
        <div className="min-h-6 text-center text-sm font-medium text-destructive">
          {/* El alerta se anuncia una vez; el reloj va aparte para no
              interrumpir al lector de pantalla cada segundo. */}
          <p role="alert">{blocked ? error : released ? null : error}</p>
          {/* Sin región viva: se puede leer, pero no interrumpe cada segundo. */}
          {blocked && (
            <p className="tabular-nums">
              Probá de nuevo en {formatClock(blockedFor)}.
            </p>
          )}
          <p role="status" className="text-muted-foreground">
            {released ? "Ya podés probar de nuevo." : info}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        {KEYS.map((key) => (
          <Button
            key={key}
            variant="secondary"
            className={keyClass}
            disabled={pending || blocked}
            onClick={() => press(key)}
          >
            {key}
          </Button>
        ))}
        <Button
          variant="ghost"
          className={keyClass}
          disabled={pending || digits.length === 0}
          onClick={erase}
          aria-label="Borrar"
        >
          <Delete className="size-7" />
        </Button>
        <Button
          variant="secondary"
          className={keyClass}
          disabled={pending || blocked}
          onClick={() => press("0")}
        >
          0
        </Button>
        <div className="flex items-center justify-center" aria-hidden>
          {pending && (
            <Loader2 className="size-7 animate-spin text-muted-foreground" />
          )}
        </div>
      </div>
    </main>
  )
}
