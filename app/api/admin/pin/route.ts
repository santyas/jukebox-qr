import { adminHandler, json } from "@/lib/http"
import { regeneratePin } from "@/lib/jukebox"

/** Genera un PIN nuevo: expulsa la sesión activa y levanta el bloqueo global. */
export const POST = adminHandler(async () =>
  json({ pin: await regeneratePin() })
)
