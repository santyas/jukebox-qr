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
import { formatClock } from "@/hooks/use-countdown"
import { usePolling } from "@/hooks/use-polling"
import type { AdminState } from "@/lib/admin"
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
  const [state, setState] = useState(initialState)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [devices, setDevices] = useState<SpotifyDevice[] | null>(null)
  const result = spotifyResult ? SPOTIFY_RESULTS[spotifyResult] : undefined

  const refresh = useCallback(async () => {
    const response = await fetch("/api/admin/state", { cache: "no-store" })
    if (response.status === 401) {
      router.refresh()
      return
    }
    if (response.ok) setState(await response.json())
  }, [router])

  usePolling(() => void refresh(), 15_000)

  const run = async (
    key: string,
    input: RequestInfo,
    init?: RequestInit
  ): Promise<Response | null> => {
    setBusy(key)
    setError(null)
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
      await refresh()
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
    if (response) setDevices((await response.json()).devices)
  }

  const logout = async () => {
    await fetch("/api/admin/logout", { method: "POST" })
    router.refresh()
  }

  const spinner = (key: string) =>
    busy === key ? <Loader2 className="animate-spin" /> : null

  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col gap-4 px-4 pt-6 pb-10">
      <header className="flex items-center justify-between">
        <Brand />
        <Button variant="ghost" size="sm" onClick={logout}>
          <LogOut /> Salir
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
            onClick={() => run("pin", "/api/admin/pin", { method: "POST" })}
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
                run("enabled", "/api/admin/enabled", {
                  method: "POST",
                  body: JSON.stringify({ enabled: checked === true }),
                })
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
              ? `${state.session.changesCount} de ${state.session.maxChanges} cambios · quedan ${formatClock(state.session.secondsLeft)}`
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
                run("kick", "/api/admin/session", { method: "DELETE" })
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
                <span className="text-muted-foreground">Reproduce en: </span>
                <span className="font-medium">
                  {state.device?.name ?? "el dispositivo activo"}
                </span>
              </p>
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
