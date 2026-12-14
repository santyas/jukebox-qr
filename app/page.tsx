import { JukeboxApp } from "@/components/jukebox/jukebox-app"
import { readGuestSessionId } from "@/lib/auth"
import { getGuestStatus } from "@/lib/jukebox"

export default async function Page() {
  const status = await getGuestStatus(await readGuestSessionId())
  return <JukeboxApp initialStatus={status} />
}
