'use client'

import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { Room, RoomEvent, Track, type RemoteTrack } from 'livekit-client'
import { fetcher, sendJson } from '@/lib/fetcher'

export type Broadcast = {
  id: number
  title: string
  kind: 'news' | 'podcast'
  hostName: string
  channelSlug: string | null
  channelName: string | null
  startedAt: number
}

export function useLiveBroadcast() {
  const { data, mutate } = useSWR<{ configured: boolean; broadcast: Broadcast | null }>(
    '/api/live',
    fetcher,
    { refreshInterval: 5000 },
  )
  return { configured: data?.configured ?? false, broadcast: data?.broadcast ?? null, refresh: mutate }
}

type Tracks = { video: RemoteTrack | null; audio: RemoteTrack | null }

/** Joins the active broadcast as a viewer while `enabled` is true. */
export function useLiveRoom(enabled: boolean, broadcastId: number | null) {
  const [tracks, setTracks] = useState<Tracks>({ video: null, audio: null })
  const [status, setStatus] = useState<'idle' | 'connecting' | 'connected' | 'error'>('idle')

  useEffect(() => {
    if (!enabled || broadcastId == null) {
      setStatus('idle')
      return
    }
    let cancelled = false
    const room = new Room({ adaptiveStream: true, dynacast: true })

    const sync = () => {
      let video: RemoteTrack | null = null
      let audio: RemoteTrack | null = null
      room.remoteParticipants.forEach((p) => {
        p.trackPublications.forEach((pub) => {
          if (!pub.track) return
          if (pub.track.kind === Track.Kind.Video) video = pub.track
          if (pub.track.kind === Track.Kind.Audio) audio = pub.track
        })
      })
      if (!cancelled) setTracks({ video, audio })
    }

    room
      .on(RoomEvent.TrackSubscribed, sync)
      .on(RoomEvent.TrackUnsubscribed, sync)
      .on(RoomEvent.TrackMuted, sync)
      .on(RoomEvent.TrackUnmuted, sync)
      .on(RoomEvent.ParticipantDisconnected, sync)
      .on(RoomEvent.Disconnected, () => {
        if (!cancelled) setTracks({ video: null, audio: null })
      })

    setStatus('connecting')
    sendJson<{ token: string; url: string }>('/api/live/token', 'POST', {})
      .then(async ({ token, url }) => {
        if (cancelled) return
        await room.connect(url, token)
        if (cancelled) return room.disconnect()
        setStatus('connected')
        sync()
      })
      .catch(() => {
        if (!cancelled) setStatus('error')
      })

    return () => {
      cancelled = true
      room.disconnect()
      setTracks({ video: null, audio: null })
    }
  }, [enabled, broadcastId])

  return { ...tracks, status }
}

/** Attaches a LiveKit track to a media element for as long as both exist. */
export function useAttachTrack(
  track: RemoteTrack | null,
  el: HTMLMediaElement | null,
) {
  useEffect(() => {
    if (!track || !el) return
    track.attach(el)
    el.play().catch(() => {})
    return () => {
      track.detach(el)
    }
  }, [track, el])
}
