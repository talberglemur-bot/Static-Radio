import { AccessToken } from 'livekit-server-sdk'
import { and, desc, eq, gt, isNull } from 'drizzle-orm'
import { db } from '@/lib/db'
import { channel, liveBroadcast } from '@/lib/db/schema'

export const BROADCAST_TIMEOUT_MS = 30_000

export type BroadcastKind = 'news' | 'podcast'

export type PublicBroadcast = {
  id: number
  title: string
  kind: BroadcastKind
  hostName: string
  channelSlug: string | null
  channelName: string | null
  startedAt: number
}

export function livekitConfigured() {
  return !!(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY && process.env.LIVEKIT_API_SECRET)
}

export function livekitUrl() {
  return process.env.LIVEKIT_URL!
}

export async function createRoomToken(opts: {
  room: string
  identity: string
  name: string
  publish: boolean
}) {
  const at = new AccessToken(process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET, {
    identity: opts.identity,
    name: opts.name,
    ttl: opts.publish ? '6h' : '2h',
  })
  at.addGrant({
    room: opts.room,
    roomJoin: true,
    canPublish: opts.publish,
    canPublishData: false,
    canSubscribe: true,
  })
  return at.toJwt()
}

export async function getActiveBroadcast() {
  const [row] = await db
    .select({
      id: liveBroadcast.id,
      room: liveBroadcast.room,
      title: liveBroadcast.title,
      kind: liveBroadcast.kind,
      hostName: liveBroadcast.hostName,
      startedAt: liveBroadcast.startedAt,
      channelSlug: channel.slug,
      channelName: channel.name,
    })
    .from(liveBroadcast)
    .leftJoin(channel, eq(channel.id, liveBroadcast.channelId))
    .where(
      and(
        isNull(liveBroadcast.endedAt),
        gt(liveBroadcast.heartbeatAt, new Date(Date.now() - BROADCAST_TIMEOUT_MS)),
      ),
    )
    .orderBy(desc(liveBroadcast.id))
    .limit(1)
  return row ?? null
}

export function toPublic(row: NonNullable<Awaited<ReturnType<typeof getActiveBroadcast>>>): PublicBroadcast {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind === 'podcast' ? 'podcast' : 'news',
    hostName: row.hostName,
    channelSlug: row.channelSlug ?? null,
    channelName: row.channelName ?? null,
    startedAt: row.startedAt.getTime(),
  }
}

export async function channelIdForSlug(slug: string | null | undefined) {
  if (!slug) return null
  const [row] = await db
    .select({ id: channel.id, closedAt: channel.closedAt })
    .from(channel)
    .where(eq(channel.slug, slug))
  if (!row || (row.closedAt && row.closedAt.getTime() <= Date.now())) return null
  return row.id
}
