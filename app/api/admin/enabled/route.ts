import { z } from "zod"

import { adminHandler, errorJson, json, readJson } from "@/lib/http"
import { setEnabled } from "@/lib/jukebox"

const bodySchema = z.object({ enabled: z.boolean() })

export const POST = adminHandler(async (request: Request) => {
  const body = bodySchema.safeParse(await readJson(request))
  if (!body.success) return errorJson(400, "Valor inválido")
  await setEnabled(body.data.enabled)
  return json({ enabled: body.data.enabled })
})
