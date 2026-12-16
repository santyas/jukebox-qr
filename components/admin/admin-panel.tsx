"use client"

import {
  KeyRound,
  Loader2,
  LogOut,
  MonitorSpeaker,
  Power,
  RefreshCw,
  ShieldAlert,
  UserX,
} from "lucide-react"
import { useRouter } from "next/navigation"
import { useCallback, useState } from "react"

import { Brand } from "@/components/jukebox/brand"
import { NowPlayingCard } from "@/components/jukebox/now-playing-card"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { formatClock, useCountdown } from "@/hooks/use-countdown"
import { usePolling } from "@/hooks/use-polling"
import type { AdminState } from "@/lib/admin"
import { mergePin } from "@/lib/admin-merge"
import { RequestOrder } from "@/lib/request-order"
import type { SpotifyDevice } from "@/lib/spotify"

const SPOTIFY_RESULTS: Record<string, { ok: boolean; text: string }> = {
  linked: { ok: true, text: "Spotify quedó vinculado." },
  denied: { ok: false, text: "Cancelaste la vinculación con Spotify." },
  invalid_state: { ok: false, text: "La vinculación expiró. Probá de nuevo." },
  unauthorized: { ok: false, text: "Tu sesión de admin venció." },
  missing_code: { ok: false, text: "Spotify no devolvió el código." },
  error: { ok: false, text: "No se pudo vincular Spotify. Revisá los logs." },
}

type Props = {
  initialState: AdminState
  spotifyResult?: string
}

export function AdminPanel({ initialState, spotifyResult }: Props) {
  const router = useRouter()
  // `at`: cuándo llegó el estado, para que el reloj del turno siga corriendo.
  const [snapshot, setSnapshot] = useState(() => ({
    state: initialState,
    at: Date.now(),
  }))
  const state = snapshot.state
  // Un poll que salió antes de "Generar PIN nuevo" no puede mostrar el viejo.
  const [order] = useState(() => new RequestOrder())
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [devices, setDevices] = useState<SpotifyDevice[] | null>(null)
  const result = spotifyResult ? SPOTIFY_RESULTS[spotifyResult] : undefined

  /** Devuelve false si no se pudo actualizar (para avisar después de un cambio). */
  const refresh = useCallback(async (): Promise<boolean> => {
    const ticket = order.beginRead()
    try {
      const response = await fetch("/api/admin/state", { cache: "no-store" })
      if (response.status === 401) {
        router.refresh()
        return true
      }
      if (!response.ok) return false
      const next = (await response.json()) as AdminState
      if (order.accept(ticket)) {
        // El PIN se elige por número de rotación, no por orden de llegada.
        setSnapshot((current) => {
          const { pin, pinGeneration } = mergePin(current.state, next)
          return { state: { ...next, pin, pinGeneration }, at: Date.now() }
        })
      }
      return true
    } catch {
      return false
    }
  }, [order, router])

  usePolling(() => void refresh(), 15_000)

  const sessionWindow = state.session
    ? {
        start: snapshot.at,
        end: snapshot.at + state.session.secondsLeft * 1000,
      }
    : null
  const sessionSecondsLeft = useCountdown(sessionWindow)

  /**
   * `confirmed` traduce la respuesta OK a lo que ya se sabe que cambió (el PIN
   * nuevo, el encendido): se muestra aunque después falle la recarga del panel.
   */
  const run = async (
    key: string,
    input: RequestInfo,
    init?: RequestInit,
    confirmed?: (body: unknown) => Partial<AdminState>
  ): Promise<Response | null> => {
    setBusy(key)
    setError(null)
    // Lecturas que salgan desde acá pueden traer algo más nuevo que esta
    // escritura (otra pestaña que rotó el PIN mientras tanto).
    const mark = order.mark()
    try {
      const response = await fetch(input, {
        ...init,
        headers: { "Content-Type": "application/json", ...init?.headers },
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        setError(data.error ?? `Error ${response.status}`)
        return null
      }
      order.wrote()
      const body: unknown = confirmed
        ? await response
            .clone()
            .json()
            .catch(() => null)
        : null
      const patch = confirmed?.(body) ?? {}
      const { pin, pinGeneration } = patch
      if (pin !== undefined && pinGeneration !== undefined) {
        // Un PIN confirmado se muestra ya, salvo que en pantalla haya uno de
        // una rotación más nueva (por ejemplo, de otra pestaña).
        setSnapshot((current) =>
          pinGeneration >= current.state.pinGeneration
            ? { ...current, state: { ...current.state, ...patch } }
            : current
        )
      }
      if (!(await refresh())) {
        // Lo demás (encendido, expulsión) solo si no se mostró una lectura
        // que salió después del pedido.
        if (pin === undefined && confirmed && !order.appliedAfter(mark)) {
          setSnapshot((current) => ({
            ...current,
            state: { ...current.state, ...patch },
          }))
        }
        setError(
          "El cambio se hizo, pero no pudimos actualizar el panel. Recargá la página."
        )
      }
      return response
    } catch {
      setError("Sin conexión")
      return null
    } finally {
      setBusy(null)
    }
  }

  const loadDevices = async () => {
    const response = await run("devices", "/api/admin/devices")
    if (!response) return
    const data = await response.json().catch(() => null)
    if (Array.isArray(data?.devices)) setDevices(data.devices)
    else setError("No se pudo leer la lista de dispositivos.")
  }

  const logout = async () => {
    setBusy("logout")
    setError(null)
    try {
      const response = await fetch("/api/admin/logout", { method: "POST" })
      if (!response.ok) throw new Error(String(response.status))
      router.refresh()
    } catch {
      setError("No se pudo cerrar la sesión. Probá de nuevo.")
    } finally {
      setBusy(null)
    }
  }

  const spinner = (key: string) =>
    busy === key ? <Loader2 className="animate-spin" /> : null

  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col gap-4 px-4 pt-6 pb-10">
      <header className="flex items-center justify-between">
        <Brand />
        <Button
          variant="ghost"
          size="sm"
          disabled={busy !== null}
          onClick={logout}
        >
          {spinner("logout") ?? <LogOut />} Salir
        </Button>
      </header>

      {result && (
        <Alert variant={result.ok ? "default" : "destructive"}>
          <AlertDescription>{result.text}</AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {state.lock && (
        <Alert variant="destructive">
          <ShieldAlert />
          <AlertTitle>Jukebox bloqueado</AlertTitle>
          <AlertDescription>
            Hubo {state.lock.failures} intentos de PIN fallidos. Generá un PIN
            nuevo y actualizalo junto al QR para reactivarlo.
          </AlertDescription>
        </Alert>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="size-4" /> PIN actual
          </CardTitle>
          <CardDescription>Anotalo junto al código QR.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-center font-mono text-7xl font-bold tracking-[0.3em] tabular-nums">
            {state.pin}
          </p>
          <Button
            size="lg"
            className="h-12 w-full"
            disabled={busy !== null}
            onClick={() =>
              run("pin", "/api/admin/pin", { method: "POST" }, (body) => {
                const { pin, pinGeneration } = (body ?? {}) as {
                  pin?: unknown
                  pinGeneration?: unknown
                }
                // Rotar expulsa al pasajero y levanta el bloqueo.
                return typeof pin === "string" &&
                  typeof pinGeneration === "number"
                  ? { pin, pinGeneration, lock: null, session: null }
                  : {}
              })
            }
          >
            {spinner("pin") ?? <RefreshCw />} Generar PIN nuevo
          </Button>
          <p className="text-xs text-muted-foreground">
            Al generar uno nuevo se expulsa al pasajero actual
            {state.lock ? " y se levanta el bloqueo" : ""}.
          </p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Power className="size-4" /> Servicio
          </CardTitle>
          <CardDescription>
            {state.enabled
              ? "Los pasajeros pueden elegir música."
              : "Apagado para los pasajeros."}
          </CardDescription>
          <CardAction>
            <Switch
              checked={state.enabled}
              disabled={busy !== null}
              aria-label="Encender o apagar el jukebox"
              onCheckedChange={(checked) =>
                run(
                  "enabled",
                  "/api/admin/enabled",
                  {
                    method: "POST",
                    body: JSON.stringify({ enabled: checked === true }),
                  },
                  () => ({ enabled: checked === true })
                )
              }
            />
          </CardAction>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserX className="size-4" /> Sesión actual
          </CardTitle>
          <CardDescription>
            {state.session
              ? `${state.session.changesCount} de ${state.session.maxChanges} cambios · quedan ${formatClock(sessionSecondsLeft)}`
              : "Nadie está usando el jukebox."}
          </CardDescription>
        </CardHeader>
        {state.session && (
          <CardContent>
            <Button
              variant="destructive"
              className="w-full"
              disabled={busy !== null}
              onClick={() =>
                run("kick", "/api/admin/session", { method: "DELETE" }, () => ({
                  session: null,
                }))
              }
            >
              {spinner("kick") ?? <UserX />} Expulsar sesión
            </Button>
          </CardContent>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MonitorSpeaker className="size-4" /> Spotify
          </CardTitle>
          <CardAction>
            <Badge variant={state.spotifyLinked ? "default" : "destructive"}>
              {state.spotifyLinked ? "Vinculado" : "Sin vincular"}
            </Badge>
          </CardAction>
        </CardHeader>
        <CardContent className="space-y-4">
          {state.spotifyLinked && <NowPlayingCard track={state.nowPlaying} />}

          {state.spotifyLinked && (
            <div className="space-y-2">
              <p className="text-sm">
                <span className="text-muted-foreground">
                  Dispositivo elegido:{" "}
                </span>
                <span className="font-medium">
                  {state.device?.name ?? "el que esté activo"}
                </span>
              </p>
              {state.nowPlaying?.deviceName && (
                <p className="text-sm">
                  <span className="text-muted-foreground">
                    {state.nowPlaying.isPlaying
                      ? "Spotify está sonando en: "
                      : "Spotify está en pausa en: "}
                  </span>
                  <span className="font-medium">
                    {state.nowPlaying.deviceName}
                  </span>
                </p>
              )}
              <div className="flex gap-2">
                <Button
                  variant="secondary"
                  className="flex-1"
                  disabled={busy !== null}
                  onClick={loadDevices}
                >
                  {spinner("devices")} Elegir dispositivo
                </Button>
                {state.device && (
                  <Button
                    variant="ghost"
                    disabled={busy !== null}
                    onClick={() =>
                      run("device", "/api/admin/device", { method: "DELETE" })
                    }
                  >
                    Usar el activo
                  </Button>
                )}
              </div>
              {devices && (
                <ul className="space-y-2">
                  {devices.length === 0 && (
                    <li className="text-sm text-muted-foreground">
                      No hay dispositivos. Abrí Spotify en el celular y volvé a
                      buscar.
                    </li>
                  )}
                  {devices.map((device) => (
                    <li key={device.id}>
                      <Button
                        variant={
                          state.device?.id === device.id ? "default" : "outline"
                        }
                        className="w-full justify-between"
                        disabled={busy !== null}
                        onClick={async () => {
                          const ok = await run("device", "/api/admin/device", {
                            method: "POST",
                            body: JSON.stringify({
                              id: device.id,
                              name: device.name,
                            }),
                          })
                          if (ok) setDevices(null)
                        }}
                      >
                        <span className="truncate">{device.name}</span>
                        <span className="text-xs opacity-70">
                          {device.type}
                          {device.isActive ? " · activo" : ""}
                        </span>
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <Button
            variant={state.spotifyLinked ? "outline" : "default"}
            className="w-full"
            render={<a href="/api/admin/spotify/login" />}
          >
            {state.spotifyLinked ? "Volver a vincular" : "Vincular Spotify"}
          </Button>
        </CardContent>
      </Card>
    </main>
  )
}
