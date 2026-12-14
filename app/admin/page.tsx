import type { Metadata } from "next"

import { AdminLogin } from "@/components/admin/admin-login"
import { AdminPanel } from "@/components/admin/admin-panel"
import { getAdminState } from "@/lib/admin"
import { isAdmin } from "@/lib/auth"

export const metadata: Metadata = { title: "Admin · Jukebox" }

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ spotify?: string }>
}) {
  if (!(await isAdmin())) return <AdminLogin />
  const [state, params] = await Promise.all([getAdminState(), searchParams])
  return <AdminPanel initialState={state} spotifyResult={params.spotify} />
}
