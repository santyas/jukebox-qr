import { cookies } from "next/headers"
import { NextResponse, type NextRequest } from "next/server"

import { isAdmin, OAUTH_STATE_COOKIE } from "@/lib/auth"
import { getConfig } from "@/lib/config"
import { exchangeCodeForTokens } from "@/lib/spotify"

// Se usa el origen del Redirect URI registrado (en dev, request.url puede
// decir "localhost" aunque la app se abra en 127.0.0.1 y la cookie no viaje).
function backToAdmin(_request: NextRequest, result: string) {
  const url = new URL("/admin", getConfig().SPOTIFY_REDIRECT_URI)
  url.searchParams.set("spotify", result)
  const response = NextResponse.redirect(url)
  response.cookies.delete(OAUTH_STATE_COOKIE)
  return response
}

export async function GET(request: NextRequest) {
  if (!(await isAdmin())) return backToAdmin(request, "unauthorized")

  const params = request.nextUrl.searchParams
  const expectedState = (await cookies()).get(OAUTH_STATE_COOKIE)?.value
  if (!expectedState || params.get("state") !== expectedState) {
    return backToAdmin(request, "invalid_state")
  }
  if (params.get("error")) return backToAdmin(request, "denied")

  const code = params.get("code")
  if (!code) return backToAdmin(request, "missing_code")

  try {
    await exchangeCodeForTokens(code)
    return backToAdmin(request, "linked")
  } catch (error) {
    console.error("[jukebox] OAuth de Spotify", error)
    return backToAdmin(request, "error")
  }
}
