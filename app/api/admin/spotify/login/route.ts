import { randomUUID } from "node:crypto"

import { NextResponse } from "next/server"

import { cookieOptions, isAdmin, OAUTH_STATE_COOKIE } from "@/lib/auth"
import { getConfig } from "@/lib/config"
import { buildAuthorizeUrl } from "@/lib/spotify"

/** Inicia el OAuth de Spotify (solo el dueño, con sesión de admin). */
export async function GET() {
  if (!(await isAdmin())) {
    return NextResponse.redirect(
      new URL("/admin", getConfig().SPOTIFY_REDIRECT_URI)
    )
  }
  const state = randomUUID()
  const response = NextResponse.redirect(buildAuthorizeUrl(state))
  response.cookies.set(OAUTH_STATE_COOKIE, state, cookieOptions(10 * 60))
  return response
}
