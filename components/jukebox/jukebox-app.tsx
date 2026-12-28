"use client"

import { Loader2, Repeat, SkipBack, SkipForward, Timer } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { Brand } from "@/components/jukebox/brand"
import { GenreGrid } from "@/components/jukebox/genre-grid"
import {
  feedbackDurationMs,
  playedText,
  skippedText,
  type Feedback,
} from "@/components/jukebox/feedback"
import { spotifyErrorMessage } from "@/components/jukebox/messages"
import { NowPlayingCard } from "@/components/jukebox/now-playing-card"
import { PinPad } from "@/components/jukebox/pin-pad"
import { StatusMessage } from "@/components/jukebox/status-message"
import { Button } from "@/components/ui/button"
import { findPlaylist } from "@/config/playlists"
import {
  formatClock,
  useCountdown,
  type CountdownWindow,
} from "@/hooks/use-countdown"
import { useFocusOnMount } from "@/hooks/use-focus-on-mount"
import { usePolling } from "@/hooks/use-polling"
import { exhaust, initialSnapshot, nextSnapshot } from "@/lib/guest-view"
import type { GuestStatus } from "@/lib/jukebox"
import { RequestOrder } from "@/lib/request-order"
import type { NowPlaying } from "@/lib/spotify"

const POLL_MS = 15_000

type ActiveStatus = Extract<GuestStatus, { state: "active" }>

export function JukeboxApp({ initialStatus }: { initialStatus: GuestStatus }) {
  // Estado en pantalla, cuándo llegó y en qué vista (ver lib/guest-view).
  const [snapshot, setSnapshot] = useState(() =>
    initialSnapshot(initialStatus, Date.now())
  )
  const status = snapshot.status
  const currentState = useRef(status.state)
  useEffect(() => {
    currentState.current = status.state
  }, [status.state])
  const setStatus = useCallback((next: GuestStatus, fromView?: number) => {
    setSnapshot((current) => nextSnapshot(current, next, Date.now(), fromView))
  }, [])
  // undefined = todavía no se consultó (se muestra "buscando").
  const [nowPlaying, setNowPlaying] = useState<NowPlaying | null>()
  const [notice, setNotice] = useState<string | null>(null)
  // Cuándo salió el último poll que dijo que esta IP ya puede probar el PIN
  // (un poll posterior con espera no lo borra: el teclado ya se liberó).
  const [pinFreedAt, setPinFreedAt] = useState<number | null>(null)
  // Un poll que salió antes de un login o un cambio no puede pisarlo al llegar.
  const [order] = useState(() => new RequestOrder())
  // El pasajero eligió "Empezar un turno nuevo": su turno sigue vivo en el
  // servidor, pero se queda en el teclado hasta que ingrese el PIN.
  const reentering = useRef(false)

  /** `fromView`: la vista donde se pidió; si ya cambió, la respuesta llegó tarde. */
  const applyWrite = useCallback(
    (next: GuestStatus, fromView?: number) => {
      // Una acción del turno anterior que responde tarde no saca al pasajero
      // del teclado si ya eligió empezar uno nuevo.
      if (reentering.current && next.state === "active") return
      order.wrote()
      setStatus(next, fromView)
    },
    [order, setStatus]
  )

  const refresh = useCallback(async () => {
    const ticket = order.beginRead()
    const startedAt = Date.now()
    try {
      const response = await fetch("/api/status", { cache: "no-store" })
      if (!response.ok || !order.isFresh(ticket)) return
      const data = (await response.json()) as {
        status: GuestStatus
        nowPlaying: NowPlaying | null
        pinRetryAfter?: number
      }
      if (!order.accept(ticket)) return
      const next: GuestStatus =
        reentering.current && data.status.state === "active"
          ? { state: "needs_pin" }
          : data.status
      if (currentState.current === "active" && next.state === "needs_pin") {
        setNotice("Tu turno terminó. Ingresá el PIN para elegir de nuevo.")
      }
      setStatus(next)
      setNowPlaying(data.nowPlaying)
      if ((data.pinRetryAfter ?? 0) === 0) setPinFreedAt(startedAt)
    } catch {
      // Sin conexión: se reintenta en el próximo ciclo.
    }
  }, [order, setStatus])

  usePolling(refresh, POLL_MS, { immediate: true })

  // Un 409 dice que el turno no tiene más cambios: se refleja solo si la
  // pantalla sigue en ese turno (si ya terminó, el 409 llegó tarde).
  const markExhausted = useCallback(
    (fromView: number) => {
      order.wrote() // un poll que salió antes no repone el saldo
      setSnapshot((current) => exhaust(current, fromView))
    },
    [order]
  )

  const endTurn = useCallback(
    (message: string, { reenter = false } = {}) => {
      reentering.current = reenter
      setNotice(message)
      applyWrite({ state: "needs_pin" })
    },
    [applyWrite]
  )

  const view = snapshot.view

  if (status.state === "disabled" || status.state === "locked") {
    return <StatusMessage state={status.state} />
  }

  if (status.state === "needs_pin") {
    return (
      <PinPad
        notice={notice}
        freedAt={pinFreedAt}
        onSuccess={(next) => {
          reentering.current = false
          setNotice(null)
          // Lo que sonaba antes del turno se vuelve a consultar.
          setNowPlaying(undefined)
          applyWrite(next)
          void refresh()
        }}
        onUnavailable={(reason) => {
          // Apagado o bloqueado ya confirmado: se muestra sin esperar al GET.
          // Solo si la pantalla sigue en el teclado que hizo el pedido.
          if (reason === "disabled" || reason === "locked") {
            applyWrite({ state: reason }, view)
          }
          void refresh()
        }}
      />
    )
  }

  return (
    <ActiveJukebox
      status={status}
      syncedAt={snapshot.at}
      view={view}
      nowPlaying={nowPlaying}
      onStatus={applyWrite}
      onRefresh={refresh}
      onEndTurn={endTurn}
      onExhausted={markExhausted}
    />
  )
}

type ActiveProps = {
  status: ActiveStatus
  syncedAt: number
  /** Vista en la que se renderizó: las respuestas la llevan de vuelta. */
  view: number
  nowPlaying: NowPlaying | null | undefined
  onStatus: (status: GuestStatus, fromView?: number) => void
  onRefresh: () => Promise<void>
  onEndTurn: (message: string, options?: { reenter?: boolean }) => void
  onExhausted: (fromView: number) => void
}

function ActiveJukebox({
  status,
  syncedAt,
  view,
  nowPlaying,
  onStatus,
  onRefresh,
  onEndTurn,
  onExhausted,
}: ActiveProps) {
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<Feedback | null>(null)
  // Las confirmaciones se borran solas; un aviso nuevo reinicia la cuenta.
  useEffect(() => {
    const duration = feedback ? feedbackDurationMs(feedback) : null
    if (duration === null) return
    const timer = setTimeout(() => setFeedback(null), duration)
    return () => clearTimeout(timer)
  }, [feedback])
  // Cooldown informado por un 429 (por si el reloj local quedó atrasado).
  const [cooldownOverride, setCooldownOverride] =
    useState<CountdownWindow | null>(null)

  const session = { start: syncedAt, end: syncedAt + status.secondsLeft * 1000 }
  const serverCooldown =
    status.cooldownSeconds > 0
      ? { start: syncedAt, end: syncedAt + status.cooldownSeconds * 1000 }
      : null
  const cooldownWindow =
    cooldownOverride !== null &&
    cooldownOverride.end > (serverCooldown?.end ?? 0)
      ? cooldownOverride
      : serverCooldown

  const secondsLeft = useCountdown(session, () => void onRefresh())
  const cooldown = useCountdown(cooldownWindow)
  const exhausted = status.changesLeft === 0
  // El reloj llegó a cero: no se habilita nada mientras se confirma el estado.
  const expired = secondsLeft === 0
  const headingRef = useFocusOnMount<HTMLHeadingElement>()

  const runAction = async (
    pendingKey: string,
    url: string,
    body: unknown,
    successText: string,
    refreshDelayMs: number
  ) => {
    setPendingId(pendingKey)
    setFeedback(null)
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await response.json().catch(() => ({}))
      if (response.ok) {
        // La acción se aplicó; si el servidor no pudo leer el estado, se pide.
        if (data.status) onStatus(data.status, view)
        else void onRefresh()
        setFeedback({ tone: "ok", text: successText })
        setTimeout(() => void onRefresh(), refreshDelayMs)
        return
      }
      switch (response.status) {
        case 403:
          onEndTurn("Tu turno terminó o lo tomó otro pasajero.")
          return
        case 409:
          // Se agotaron los cambios (quizás en otra pestaña): el turno sigue.
          // Se refleja ya, sin esperar a que el refresco llegue con mala señal.
          onExhausted(view)
          setFeedback({
            tone: "error",
            text: "Usaste todos tus cambios de playlist. Podés seguir pasando temas.",
          })
          await onRefresh()
          return
        case 429: {
          const now = Date.now()
          setCooldownOverride({
            start: now,
            end: now + (data.retryAfter ?? 5) * 1000,
          })
          setFeedback({
            tone: "error",
            text: "Esperá unos segundos entre cambios.",
          })
          return
        }
        case 502:
          setFeedback({ tone: "error", text: spotifyErrorMessage(data.code) })
          return
        case 503:
          if (data.reason === "disabled" || data.reason === "locked") {
            onStatus({ state: data.reason }, view)
            return
          }
          if (data.reason === "busy") {
            setFeedback({
              tone: "error",
              text: "Hay mucha gente tocando a la vez. Probá de nuevo.",
            })
            return
          }
          await onRefresh()
          return
        default:
          setFeedback({ tone: "error", text: "Algo falló. Probá de nuevo." })
      }
    } catch {
      setFeedback({
        tone: "error",
        text: "Sin conexión. Revisá los datos móviles.",
      })
    } finally {
      setPendingId(null)
    }
  }

  const play = (playlistId: string) =>
    runAction(
      playlistId,
      "/api/play",
      { playlistId },
      playedText(findPlaylist(playlistId)?.name ?? "tu playlist"),
      2500
    )

  const skip = (direction: "next" | "previous") =>
    runAction(
      `skip:${direction}`,
      "/api/skip",
      { direction },
      skippedText(direction),
      1500
    )

  const skipDisabled = pendingId !== null || cooldown > 0 || expired

  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col gap-5 px-5 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <header className="flex items-center justify-between">
        <Brand />
        {/* Destino del foco al entrar: antes de todos los controles. */}
        <h1 ref={headingRef} tabIndex={-1} className="sr-only">
          Tu turno
        </h1>
      </header>

      <dl className="grid grid-cols-2 gap-3">
        <Stat icon={Timer} label="Tiempo" value={formatClock(secondsLeft)} />
        <Stat
          icon={Repeat}
          label="Cambios"
          value={`${status.changesLeft} / ${status.maxChanges}`}
        />
      </dl>

      <NowPlayingCard
        track={nowPlaying}
        controls={
          <div className="flex shrink-0 gap-2">
            <SkipButton
              label="Tema anterior"
              icon={SkipBack}
              pending={pendingId === "skip:previous"}
              disabled={skipDisabled}
              onClick={() => void skip("previous")}
            />
            <SkipButton
              label="Tema siguiente"
              icon={SkipForward}
              pending={pendingId === "skip:next"}
              disabled={skipDisabled}
              onClick={() => void skip("next")}
            />
          </div>
        }
      />

      <div className="flex min-h-6 items-center justify-between gap-3 text-sm">
        <h2 className="font-semibold text-muted-foreground">Elegí un género</h2>
        {cooldown > 0 && (
          <span className="font-medium text-muted-foreground tabular-nums">
            Esperá {cooldown}s
          </span>
        )}
      </div>

      <p
        role="status"
        className={
          !feedback
            ? "sr-only"
            : feedback.tone === "error"
              ? "text-center text-sm font-medium text-destructive"
              : "text-center text-sm font-medium text-chart-1"
        }
      >
        {feedback?.text}
      </p>

      <GenreGrid
        activeUri={nowPlaying?.contextUri ?? null}
        pendingId={pendingId}
        disabled={exhausted || cooldown > 0 || expired}
        onSelect={(id) => void play(id)}
      />

      {exhausted && (
        <div className="space-y-3 rounded-3xl bg-card p-5 text-center ring-1 ring-foreground/10">
          <p className="font-semibold">Usaste todos tus cambios de playlist.</p>
          <p className="text-sm text-muted-foreground">
            Podés seguir pasando temas hasta que termine tu turno.
          </p>
          <Button
            size="lg"
            className="w-full"
            disabled={pendingId !== null}
            onClick={() =>
              onEndTurn("Ingresá el PIN para un turno nuevo.", {
                reenter: true,
              })
            }
          >
            Empezar un turno nuevo
          </Button>
        </div>
      )}
    </main>
  )
}

function Stat({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Timer
  label: string
  value: string
}) {
  return (
    <div className="rounded-3xl bg-card p-4 ring-1 ring-foreground/10">
      <dt className="flex items-center gap-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
        <Icon className="size-3.5" aria-hidden />
        {label}
      </dt>
      <dd className="mt-1 text-3xl font-bold tabular-nums">{value}</dd>
    </div>
  )
}

function SkipButton({
  label,
  icon: Icon,
  pending,
  disabled,
  onClick,
}: {
  label: string
  icon: typeof SkipForward
  pending: boolean
  disabled: boolean
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      variant="secondary"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="size-12 rounded-2xl"
    >
      {pending ? (
        <Loader2 className="size-5 animate-spin" aria-hidden />
      ) : (
        <Icon className="size-5" aria-hidden />
      )}
    </Button>
  )
}
