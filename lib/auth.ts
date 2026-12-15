import "server-only"

import { createHash, createHmac, timingSafeEqual } from "node:crypto"

import { jwtVerify, SignJWT } from "jose"
import { cookies } from "next/headers"

import { getConfig } from "@/lib/config"

export const GUEST_COOKIE = "jb_guest"
export const ADMIN_COOKIE = "jb_admin"
export const OAUTH_STATE_COOKIE = "jb_oauth_state"

const ADMIN_SESSION_SECONDS = 60 * 60 * 24 * 30
const GUEST_AUDIENCE = "jukebox:guest"
const ADMIN_AUDIENCE = "jukebox:admin"
const ISSUER = "jukebox-qr"

function secretKey() {
  return new TextEncoder().encode(getConfig().SESSION_SECRET)
}

export function cookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  }
}

async function sign(
  claims: Record<string, unknown>,
  audience: string,
  ttlSeconds: number
): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + ttlSeconds)
    .sign(secretKey())
}

async function verify(
  token: string | undefined,
  audience: string
): Promise<Record<string, unknown> | null> {
  if (!token) return null
  try {
    const { payload } = await jwtVerify(token, secretKey(), {
      issuer: ISSUER,
      audience,
      algorithms: ["HS256"],
    })
    return payload
  } catch {
    return null
  }
}

// ---------- Invitado ----------

export async function setGuestCookie(sessionId: string): Promise<void> {
  const ttl = getConfig().GUEST_SESSION_MINUTES * 60
  const token = await sign({ sid: sessionId }, GUEST_AUDIENCE, ttl)
  const store = await cookies()
  store.set(GUEST_COOKIE, token, cookieOptions(ttl))
}

export async function clearGuestCookie(): Promise<void> {
  const store = await cookies()
  store.delete(GUEST_COOKIE)
}

/** sessionId firmado que trae la cookie del invitado, o null. */
export async function readGuestSessionId(): Promise<string | null> {
  const store = await cookies()
  const payload = await verify(store.get(GUEST_COOKIE)?.value, GUEST_AUDIENCE)
  return typeof payload?.sid === "string" ? payload.sid : null
}

// ---------- Admin ----------

export function isValidAdminSecret(candidate: string): boolean {
  // Se comparan hashes para que el largo no filtre información.
  const a = createHash("sha256").update(candidate).digest()
  const b = createHash("sha256").update(getConfig().ADMIN_SECRET).digest()
  return timingSafeEqual(a, b)
}

/**
 * Huella del ADMIN_SECRET vigente dentro del token: cambiar la contraseña
 * invalida todas las sesiones de admin abiertas con la anterior. Es un HMAC con
 * SESSION_SECRET como clave: el contenido del JWT se puede leer, y una huella
 * calculable solo desde la contraseña permitiría probar contraseñas offline.
 */
function adminSecretVersion(): string {
  const { ADMIN_SECRET, SESSION_SECRET } = getConfig()
  return createHmac("sha256", SESSION_SECRET)
    .update(`jukebox-admin-version:${ADMIN_SECRET}`)
    .digest("base64url")
}

export async function setAdminCookie(): Promise<void> {
  const token = await sign(
    { role: "admin", sv: adminSecretVersion() },
    ADMIN_AUDIENCE,
    ADMIN_SESSION_SECONDS
  )
  const store = await cookies()
  store.set(ADMIN_COOKIE, token, cookieOptions(ADMIN_SESSION_SECONDS))
}

export async function clearAdminCookie(): Promise<void> {
  const store = await cookies()
  store.delete(ADMIN_COOKIE)
}

export async function isAdmin(): Promise<boolean> {
  const store = await cookies()
  const payload = await verify(store.get(ADMIN_COOKIE)?.value, ADMIN_AUDIENCE)
  return payload?.role === "admin" && payload.sv === adminSecretVersion()
}
