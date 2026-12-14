import { adminHandler, json } from "@/lib/http"
import { kickSession } from "@/lib/jukebox"

/** Expulsa la sesión actual del invitado. */
export const DELETE = adminHandler(async () => {
  await kickSession()
  return json({ ok: true })
})
