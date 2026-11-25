'use client'

import { useEffect, useState } from 'react'
import { Loader2, Mic, Play, Radio, Tv, X } from 'lucide-react'
import type { RemoteTrack } from 'livekit-client'
import { useAttachTrack, type Broadcast } from '@/hooks/use-live-broadcast'
import { cn } from '@/lib/utils'

function useElapsed(since: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  const s = Math.max(0, Math.floor((now - since) / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(sec).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`
}

export function LiveBadge({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-sm bg-destructive px-2 py-0.5 font-mono text-xs font-bold uppercase tracking-wider text-primary-foreground',
        className,
      )}
    >
      <span className="size-1.5 animate-pulse rounded-full bg-primary-foreground motion-reduce:animate-none" aria-hidden="true" />
      Direkte
    </span>
  )
}

export function LiveBroadcastCard({
  broadcast,
  watching,
  onWatch,
  onStop,
  video,
  status,
  onRadio,
}: {
  broadcast: Broadcast
  watching: boolean
  onWatch: () => void
  onStop: () => void
  video: RemoteTrack | null
  status: 'idle' | 'connecting' | 'connected' | 'error'
  onRadio: boolean
}) {
  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null)
  useAttachTrack(watching ? video : null, videoEl)
  const elapsed = useElapsed(broadcast.startedAt)
  const KindIcon = broadcast.kind === 'podcast' ? Mic : Tv
  const kindLabel = broadcast.kind === 'podcast' ? 'Podkast' : 'Nyheter'

  return (
    <article
      aria-label={`Direktesending: ${broadcast.title}`}
      className="flex animate-rise flex-col overflow-hidden rounded-lg bg-card shadow-sm ring-1 ring-destructive/40 motion-reduce:animate-none"
    >
      <div className="relative aspect-video w-full bg-foreground">
        {watching ? (
          <>
            {/* Audio plays through the shared live audio element, so the video stays muted. */}
            <video
              ref={setVideoEl}
              playsInline
              muted
              autoPlay
              className={cn('size-full object-contain transition-opacity duration-500', video ? 'opacity-100' : 'opacity-0')}
            />
            {!video && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-background">
                <Loader2 className="size-6 animate-spin" aria-hidden="true" />
                <p className="text-sm">
                  {status === 'error' ? 'Fikk ikke kontakt med sendingen' : 'Kobler til sendingen…'}
                </p>
              </div>
            )}
            <button
              type="button"
              onClick={onStop}
              aria-label="Lukk videoen"
              className="absolute right-2 top-2 flex size-11 items-center justify-center rounded-full bg-foreground/60 text-background backdrop-blur transition-colors hover:bg-foreground/80"
            >
              <X className="size-5" aria-hidden="true" />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={onWatch}
            className="group absolute inset-0 flex flex-col items-center justify-center gap-3 text-background"
          >
            <span className="flex size-16 items-center justify-center rounded-full bg-destructive text-primary-foreground shadow-lg transition-transform group-hover:scale-105 group-active:scale-95">
              <Play className="ml-1 size-7 fill-current" aria-hidden="true" />
            </span>
            <span className="text-sm font-semibold">Se og hør direkte</span>
          </button>
        )}
        <LiveBadge className="pointer-events-none absolute left-2 top-2" />
        <span className="pointer-events-none absolute bottom-2 left-2 rounded-sm bg-foreground/60 px-2 py-0.5 font-mono text-xs tabular-nums text-background backdrop-blur">
          {elapsed}
        </span>
      </div>

      <div className="flex flex-col gap-1 p-4">
        <p className="flex items-center gap-1.5 font-mono text-xs uppercase tracking-wider text-muted-foreground">
          <KindIcon className="size-3.5" aria-hidden="true" />
          {kindLabel} · {broadcast.hostName}
        </p>
        <h2 className="text-lg font-bold leading-snug text-balance">{broadcast.title}</h2>
        {broadcast.channelName && (
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <Radio className="size-4 shrink-0" aria-hidden="true" />
            {onRadio ? 'Du hører sendingen på radio nå' : `Sendes også på STATIC ${broadcast.channelName}`}
          </p>
        )}
      </div>
    </article>
  )
}

export function LiveAudio({ track, muted, volume }: { track: RemoteTrack | null; muted: boolean; volume: number }) {
  const [el, setEl] = useState<HTMLAudioElement | null>(null)
  useAttachTrack(track, el)
  useEffect(() => {
    if (!el) return
    el.muted = muted
    el.volume = Math.min(1, Math.max(0, volume))
    if (!muted) el.play().catch(() => {})
  }, [el, muted, volume])
  return <audio ref={setEl} autoPlay className="hidden" />
}
