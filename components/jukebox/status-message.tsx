import { Moon, ShieldAlert } from "lucide-react"

import { Brand } from "@/components/jukebox/brand"

export function StatusMessage({ state }: { state: "disabled" | "locked" }) {
  const Icon = state === "disabled" ? Moon : ShieldAlert
  return (
    <main className="mx-auto flex min-h-svh max-w-md flex-col items-center justify-center gap-6 px-6 text-center">
      <Brand />
      <Icon className="size-14 text-muted-foreground" aria-hidden />
      <div className="space-y-2">
        <h1 className="text-2xl font-bold">
          {state === "disabled"
            ? "El jukebox está apagado"
            : "Jukebox no disponible"}
        </h1>
        <p className="text-muted-foreground">
          {state === "disabled"
            ? "Volvé a intentarlo más tarde."
            : "Por ahora no se puede cambiar la música."}
        </p>
      </div>
    </main>
  )
}
