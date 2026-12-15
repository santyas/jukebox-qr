import "server-only"

import { NextResponse } from "next/server"

import { isAdmin } from "@/lib/auth"
import { BusyError } from "@/lib/jukebox"
import { logError } from "@/lib/log"
import { SpotifyError } from "@/lib/spotify"

/** IP del cliente. En Vercel, x-forwarded-for la completa la plataforma. */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")
  const first = forwarded?.split(",")[0]?.trim()
  return first || request.headers.get("x-real-ip") || "unknown"
}

export function json(data: unknown, init: ResponseInit = {}) {
  const response = NextResponse.json(data, init)
  response.headers.set("Cache-Control", "no-store")
  return response
}

export function errorJson(
  status: number,
  error: string,
  extra: Record<string, unknown> = {}
) {
  return json({ error, ...extra }, { status })
}

export async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T
  } catch {
    return null
  }
}

/** Envuelve un handler de admin: exige cookie válida y traduce errores comunes. */
export function adminHandler<Args extends unknown[]>(
  handler: (...args: Args) => Promise<Response>
) {
  return async (...args: Args): Promise<Response> => {
    if (!(await isAdmin())) return errorJson(401, "No autorizado")
    try {
      return await handler(...args)
    } catch (error) {
      return handleUnexpected(error)
    }
  }
}

export function handleUnexpected(error: unknown): Response {
  if (error instanceof BusyError) {
    return errorJson(503, error.message, { reason: "busy" })
  }
  if (error instanceof SpotifyError) {
    return errorJson(502, error.message, {
      reason: "spotify",
      code: error.code,
    })
  }
  logError("Error inesperado", error)
  return errorJson(500, "Error interno")
}
