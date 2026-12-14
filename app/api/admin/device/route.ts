import { z } from "zod"

import { adminHandler, errorJson, json, readJson } from "@/lib/http"
import { setSelectedDevice } from "@/lib/spotify"

const bodySchema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(128),
})

/** Guarda el dispositivo donde se reproduce la música. */
export const POST = adminHandler(async (request: Request) => {
  const body = bodySchema.safeParse(await readJson(request))
  if (!body.success) return errorJson(400, "Dispositivo inválido")
  await setSelectedDevice(body.data)
  return json({ device: body.data })
})

/** Vuelve a usar el dispositivo activo de la cuenta. */
export const DELETE = adminHandler(async () => {
  await setSelectedDevice(null)
  return json({ device: null })
})
