import { adminHandler, json } from "@/lib/http"
import { listDevices } from "@/lib/spotify"

export const GET = adminHandler(async () =>
  json({ devices: await listDevices() })
)
