import { cookies } from "next/headers"
import { NextResponse, type NextRequest } from "next/server"

import { isAdmin, OAUTH_STATE_COOKIE } from "@/lib/auth"
import { getConfig } from "@/lib/config"
import { logError } from "@/lib/log"
import { exchangeCodeForTokens } from "@/lib/spotify"

// Se usa el origen del Redirect URI registrado (en dev, request.url puede
// decir "localhost" aunque la app se abra en 127.0.0.1 y la cookie no viaje).
function backToAdmin(result: string, { clearState = true } = {}) {
  const url = new URL("/admin", getConfig().SPOTIFY_REDIRECT_URI)
  url.searchParams.set("spotify", result)
  const response = NextResponse.redirect(url)
  if (clearState) response.cookies.delete(OAUTH_STATE_COOKIE)
  return response
}

export async function GET(request: NextRequest) {
  if (!(await isAdmin())) {
    return backToAdmin("unauthorized", { clearState: false })
  }

  const params = request.nextUrl.searchParams
  const expectedState = (await cookies()).get(OAUTH_STATE_COOKIE)?.value
  const states = params.getAll("state")
  // Un callback de otro intento (otra pestaña) no cancela el vigente.
  if (!expectedState || states.length !== 1 || states[0] !== expectedState) {
    return backToAdmin("invalid_state", { clearState: false })
  }
  if (params.get("error")) return backToAdmin("denied")

  const codes = params.getAll("code")
  if (codes.length !== 1 || !codes[0]) return backToAdmin("missing_code")

  try {
    await exchangeCodeForTokens(codes[0])
    return backToAdmin("linked")
  } catch (error) {
    logError("OAuth de Spotify", error)
    return backToAdmin("error")
  }
}
