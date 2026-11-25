import { and, eq, isNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { liveBroadcast } from '@/lib/db/schema'
import { HttpError, errorResponse, requireStaff } from '@/lib/session'
import {
  channelIdForSlug,
  createRoomToken,
  getActiveBroadcast,
  livekitConfigured,
  livekitUrl,
  toPublic,
} from '@/lib/livekit'

export async function GET() {
  const row = await getActiveBroadcast()
  return Response.json({ configured: livekitConfigured(), broadcast: row ? toPublic(row) : null })
}

export async function POST(req: Request) {
  try {
    const staff = await requireStaff()
    if (!livekitConfigured()) throw new HttpError(503, 'Direktesending er ikke satt opp ennå')
    const body = await req.json().catch(() => ({}))
    const title = String(body.title ?? '').trim().slice(0, 120)
    if (!title) throw new HttpError(400, 'Gi sendingen en tittel')
    const kind = body.kind === 'podcast' ? 'podcast' : 'news'
    const channelId = await channelIdForSlug(body.channelSlug)

    await db
      .update(liveBroadcast)
      .set({ endedAt: new Date() })
      .where(isNull(liveBroadcast.endedAt))

    const room = `stc-live-${Date.now().toString(36)}-${crypto.randomUUID().slice(0, 8)}`
    const [created] = await db
      .insert(liveBroadcast)
      .values({ room, title, kind, hostName: staff.name, channelId })
      .returning({ id: liveBroadcast.id })

    const token = await createRoomToken({
      room,
      identity: `host-${staff.id}`,
      name: staff.name,
      publish: true,
    })
    return Response.json({ id: created.id, token, url: livekitUrl() })
  } catch (err) {
    return errorResponse(err)
  }
}

export async function PATCH(req: Request) {
  try {
    await requireStaff()
    const body = await req.json().catch(() => ({}))
    const id = Number(body.id)
    if (!Number.isInteger(id)) throw new HttpError(400, 'Mangler sending')
    const open = and(eq(liveBroadcast.id, id), isNull(liveBroadcast.endedAt))

    if (body.action === 'end') {
      await db.update(liveBroadcast).set({ endedAt: new Date() }).where(open)
    } else if (body.action === 'heartbeat') {
      const rows = await db
        .update(liveBroadcast)
        .set({ heartbeatAt: new Date() })
        .where(open)
        .returning({ id: liveBroadcast.id })
      if (rows.length === 0) throw new HttpError(410, 'Sendingen er avsluttet')
    } else if (body.action === 'simulcast') {
      const channelId = await channelIdForSlug(body.channelSlug)
      await db.update(liveBroadcast).set({ channelId }).where(open)
    } else {
      throw new HttpError(400, 'Ukjent handling')
    }
    return Response.json({ ok: true })
  } catch (err) {
    return errorResponse(err)
  }
}
