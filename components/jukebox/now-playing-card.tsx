/* eslint-disable @next/next/no-img-element */
import { Music2 } from "lucide-react"
import type { ReactNode } from "react"

import type { NowPlaying } from "@/lib/spotify"

export function NowPlayingCard({
  track,
  controls,
}: {
  /** undefined: todavía no se consultó. */
  track: NowPlaying | null | undefined
  controls?: ReactNode
}) {
  return (
    <section
      aria-label="Ahora suena"
      className="flex items-center gap-4 rounded-3xl bg-card p-3 ring-1 ring-foreground/10"
    >
      {track?.imageUrl ? (
        <img
          src={track.imageUrl}
          alt=""
          width={64}
          height={64}
          className="size-16 shrink-0 rounded-2xl object-cover"
        />
      ) : (
        <div className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-secondary">
          <Music2 className="size-7 text-muted-foreground" aria-hidden />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold tracking-wider text-chart-1 uppercase">
          {track
            ? track.isPlaying
              ? "Sonando ahora"
              : "En pausa"
            : "Ahora suena"}
        </p>
        <p className="truncate text-base font-semibold">
          {track === undefined
            ? "Buscando qué suena…"
            : (track?.title ?? "Nada por el momento")}
        </p>
        {track?.artists && (
          <p className="truncate text-sm text-muted-foreground">
            {track.artists}
          </p>
        )}
      </div>
      {controls}
    </section>
  )
}
