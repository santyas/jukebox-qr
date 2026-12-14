"use client"

import {
  AudioWaveform,
  Coffee,
  Flame,
  Guitar,
  Loader2,
  Music,
  PartyPopper,
  Sparkles,
  Volume2,
  type LucideIcon,
} from "lucide-react"

import { ACTIVE_PLAYLISTS } from "@/config/playlists"
import { cn } from "@/lib/utils"

const ICONS: Record<string, LucideIcon> = {
  camionero: Guitar,
  "pokito-de-rock": Flame,
  cachengue: PartyPopper,
  electronica: AudioWaveform,
  chill: Coffee,
  pop: Sparkles,
}

type Props = {
  activeUri: string | null
  pendingId: string | null
  disabled: boolean
  onSelect: (playlistId: string) => void
}

export function GenreGrid({ activeUri, pendingId, disabled, onSelect }: Props) {
  if (ACTIVE_PLAYLISTS.length === 0) {
    return (
      <p className="rounded-3xl bg-card p-5 text-center text-muted-foreground ring-1 ring-foreground/10">
        Todavía no hay playlists cargadas.
      </p>
    )
  }
  return (
    <ul className="grid gap-3" aria-label="Géneros">
      {ACTIVE_PLAYLISTS.map((playlist) => {
        const Icon = ICONS[playlist.id] ?? Music
        const isActive = activeUri === playlist.uri
        const isPending = pendingId === playlist.id
        return (
          <li key={playlist.id}>
            <button
              type="button"
              onClick={() => onSelect(playlist.id)}
              disabled={disabled || pendingId !== null}
              aria-pressed={isActive}
              style={{ backgroundColor: playlist.color }}
              className={cn(
                "flex h-20 w-full items-center gap-4 rounded-3xl px-5 text-left text-white shadow-lg shadow-black/30 transition outline-none",
                "focus-visible:ring-4 focus-visible:ring-white/60 active:scale-[0.98]",
                "disabled:cursor-not-allowed disabled:opacity-40",
                isActive && "ring-4 ring-white/80",
                isPending && "opacity-100"
              )}
            >
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-black/20">
                {isPending ? (
                  <Loader2 className="size-6 animate-spin" aria-hidden />
                ) : (
                  <Icon className="size-6" aria-hidden />
                )}
              </span>
              <span className="flex-1 text-xl font-bold tracking-tight">
                {playlist.name}
              </span>
              {isActive && (
                <span className="flex items-center gap-1 rounded-full bg-black/25 px-3 py-1 text-xs font-semibold">
                  <Volume2 className="size-3.5" aria-hidden />
                  Sonando
                </span>
              )}
            </button>
          </li>
        )
      })}
    </ul>
  )
}
