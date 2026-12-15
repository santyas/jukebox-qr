import { adminHandler, json } from "@/lib/http"
import { rotatePin } from "@/lib/jukebox"

/** Genera un PIN nuevo: expulsa la sesión activa y levanta el bloqueo global. */
export const POST = adminHandler(async () =>
  json(
    await rotatePin().then(({ pin, generation }) => ({
      pin,
      pinGeneration: generation,
    }))
  )
)
