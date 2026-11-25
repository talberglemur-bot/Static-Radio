import { HttpError, errorResponse, requireUser } from '@/lib/session'
import { createRoomToken, getActiveBroadcast, livekitConfigured, livekitUrl } from '@/lib/livekit'

export async function POST() {
  try {
    const u = await requireUser()
    if (!livekitConfigured()) throw new HttpError(503, 'Direktesending er ikke satt opp')
    const row = await getActiveBroadcast()
    if (!row) throw new HttpError(404, 'Ingen direktesending akkurat nå')
    const token = await createRoomToken({
      room: row.room,
      identity: `viewer-${u.id}-${crypto.randomUUID().slice(0, 6)}`,
      name: u.name,
      publish: false,
    })
    return Response.json({ id: row.id, token, url: livekitUrl() })
  } catch (err) {
    return errorResponse(err)
  }
}
