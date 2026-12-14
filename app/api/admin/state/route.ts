import { getAdminState } from "@/lib/admin"
import { adminHandler, json } from "@/lib/http"

export const GET = adminHandler(async () => json(await getAdminState()))
