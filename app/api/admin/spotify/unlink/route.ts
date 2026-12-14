import { adminHandler, json } from "@/lib/http"
import { unlinkSpotify } from "@/lib/spotify"

export const POST = adminHandler(async () => {
  await unlinkSpotify()
  return json({ ok: true })
})
