"use client"

import { Repeat, Timer } from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { Brand } from "@/components/jukebox/brand"
import { GenreGrid } from "@/components/jukebox/genre-grid"
import { spotifyErrorMessage } from "@/components/jukebox/messages"
import { NowPlayingCard } from "@/components/jukebox/now-playing-card"
import { PinPad } from "@/components/jukebox/pin-pad"
import { StatusMessage } from "@/components/jukebox/status-message"
import { Button } from "@/components/ui/button"
import { PLAYLISTS } from "@/config/playlists"
import { formatClock, useCountdown } from "@/hooks/use-countdown"
import { usePolling } from "@/hooks/use-polling"
import type { GuestStatus } from "@/lib/jukebox"
import type { NowPlaying } from "@/lib/spotify"

const POLL_MS = 15_000

type ActiveStatus = Extract<GuestStatus, { state: "active" }>

export function JukeboxApp({ initialStatus }: { initialStatus: GuestStatus }) {
  // `at` es el momento en que llegó el estado: los relojes se calculan desde ahí.
  const [snapshot, setSnapshot] = useState(() => ({
    status: initialStatus,
    at: Date.now(),
  }))
  const status = snapshot.status
  const currentState = useRef(status.state)
  useEffect(() => {
    currentState.current = status.state
  }, [status.state])
  const setStatus = useCallback((next: GuestStatus) => {
    setSnapshot({ status: next, at: Date.now() })
  }, [])
  const [nowPlaying, setNowPlaying] = useState<NowPlaying | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const response = await fetch("/api/status", { cache: "no-store" })
      if (!response.ok) return
      const data = (await response.json()) as {
        status: GuestStatus
        nowPlaying: NowPlaying | null
      }
      if (
        currentState.current === "active" &&
        data.status.state === "needs_pin"
      ) {
        setNotice("Tu turno terminó. Ingresá el PIN para elegir de nuevo.")
      }
      setStatus(data.status)
      setNowPlaying(data.nowPlaying)
    } catch {
      // Sin conexión: se reintenta en el próximo ciclo.
    }
  }, [setStatus])

  usePolling(refresh, POLL_MS)

  const endTurn = useCallback(
    (message: string) => {
      setNotice(message)
      setStatus({ state: "needs_pin" })
    },
    [setStatus]
  )

  if (status.state === "disabled" || status.state === "locked") {
    return <StatusMessage state={status.state} />
  }

  if (status.state === "needs_pin") {
    return (
      <PinPad
        notice={notice}
        onSuccess={(next) => {
          setNotice(null)
          setStatus(next)
          void refresh()
        }}
        onUnavailable={() => void refresh()}
      />
    )
  }

  return (
    <ActiveJukebox
      status={status}
      syncedAt={snapshot.at}
      nowPlaying={nowPlaying}
      onStatus={setStatus}
      onRefresh={refresh}
      onEndTurn={endTurn}
    />
  )
}

type ActiveProps = {
  status: ActiveStatus
  syncedAt: number
  nowPlaying: NowPlaying | null
  onStatus: (status: GuestStatus) => void
  onRefresh: () => Promise<void>
  onEndTurn: (message: string) => void
}

function ActiveJukebox({
  status,
  syncedAt,
  nowPlaying,
  onStatus,
  onRefresh,
  onEndTurn,
}: ActiveProps) {
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<{
    tone: "ok" | "error"
    text: string
  } | null>(null)
  // Cooldown informado por un 429 (por si el reloj local quedó atrasado).
  const [cooldownOverride, setCooldownOverride] = useState<number | null>(null)

  const sessionEnd = syncedAt + status.secondsLeft * 1000
  const serverCooldownEnd =
    status.cooldownSeconds > 0 ? syncedAt + status.cooldownSeconds * 1000 : null
  const cooldownEnd =
    cooldownOverride !== null && cooldownOverride > (serverCooldownEnd ?? 0)
      ? cooldownOverride
      : serverCooldownEnd

  const secondsLeft = useCountdown(sessionEnd, () => void onRefresh())
  const cooldown = useCountdown(cooldownEnd)
  const exhausted = status.changesLeft === 0

  const play = async (playlistId: string) => {
    const playlist = PLAYLISTS.find((item) => item.id === playlistId)
    setPendingId(playlistId)
    setFeedback(null)
    try {
      const response = await fetch("/api/play", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playlistId }),
      })
      const data = await response.json().catch(() => ({}))
      if (response.ok) {
        onStatus(data.status)
        setFeedback({
          tone: "ok",
          text: `¡Listo! Ahora suena ${playlist?.name}.`,
        })
        setTimeout(() => void onRefresh(), 2500)
        return
      }
      switch (response.status) {
        case 403:
          onEndTurn(
            data.reason === "limit_reached"
              ? "Usaste todos tus cambios. Ingresá el PIN para un turno nuevo."
              : "Tu turno terminó o lo tomó otro pasajero."
          )
          return
        case 429:
          setCooldownOverride(Date.now() + (data.retryAfter ?? 5) * 1000)
          setFeedback({
            tone: "error",
            text: "Esperá unos segundos entre cambios.",
          })
          return
        case 502:
          setFeedback({ tone: "error", text: spotifyErrorMessage(data.code) })
          return
        case 503:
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

  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col gap-5 px-5 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))]">
      <header className="flex items-center justify-between">
        <Brand />
      </header>

      <dl className="grid grid-cols-2 gap-3">
        <Stat icon={Timer} label="Tiempo" value={formatClock(secondsLeft)} />
        <Stat
          icon={Repeat}
          label="Cambios"
          value={`${status.changesLeft} / ${status.maxChanges}`}
        />
      </dl>

      <NowPlayingCard track={nowPlaying} />

      <div className="flex min-h-6 items-center justify-between gap-3 text-sm">
        <h1 className="font-semibold text-muted-foreground">Elegí un género</h1>
        {cooldown > 0 && !exhausted && (
          <span className="font-medium text-muted-foreground tabular-nums">
            Próximo cambio en {cooldown}s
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
        disabled={exhausted || cooldown > 0}
        onSelect={(id) => void play(id)}
      />

      {exhausted && (
        <div className="space-y-3 rounded-3xl bg-card p-5 text-center ring-1 ring-foreground/10">
          <p className="font-semibold">Usaste todos tus cambios.</p>
          <Button
            size="lg"
            className="w-full"
            onClick={() => onEndTurn("Ingresá el PIN para un turno nuevo.")}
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
