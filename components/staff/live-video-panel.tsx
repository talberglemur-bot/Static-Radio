'use client'

import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import {
  Camera,
  CameraOff,
  Loader2,
  Mic,
  MicOff,
  SwitchCamera,
  Tv,
  Video,
} from 'lucide-react'
import {
  Room,
  Track,
  VideoPresets,
  createLocalTracks,
  type LocalAudioTrack,
  type LocalTrack,
  type LocalVideoTrack,
} from 'livekit-client'
import { sendJson } from '@/lib/fetcher'
import { useLiveBroadcast } from '@/hooks/use-live-broadcast'
import { LiveBadge } from '@/components/radio/live-broadcast'
import { cn } from '@/lib/utils'

type ChannelOption = { slug: string; name: string; frequency: string }
type Phase = 'idle' | 'preview' | 'connecting' | 'live'
type Facing = 'user' | 'environment'

const HEARTBEAT_MS = 10_000

export function LiveVideoPanel({ channels }: { channels: ChannelOption[] }) {
  const { configured, broadcast, refresh } = useLiveBroadcast()
  const [phase, setPhase] = useState<Phase>('idle')
  const [title, setTitle] = useState('')
  const [kind, setKind] = useState<'news' | 'podcast'>('news')
  const [simulcast, setSimulcast] = useState('')
  const [facing, setFacing] = useState<Facing>('user')
  const [micOn, setMicOn] = useState(true)
  const [camOn, setCamOn] = useState(true)
  const [busy, setBusy] = useState(false)

  const videoRef = useRef<HTMLVideoElement>(null)
  const tracksRef = useRef<LocalTrack[]>([])
  const roomRef = useRef<Room | null>(null)
  const broadcastIdRef = useRef<number | null>(null)
  const wakeLockRef = useRef<WakeLockSentinel | null>(null)

  const videoTrack = () => tracksRef.current.find((t) => t.kind === Track.Kind.Video) as LocalVideoTrack | undefined
  const audioTrack = () => tracksRef.current.find((t) => t.kind === Track.Kind.Audio) as LocalAudioTrack | undefined

  function stopTracks() {
    tracksRef.current.forEach((t) => t.stop())
    tracksRef.current = []
  }

  async function startPreview() {
    setBusy(true)
    try {
      const tracks = await createLocalTracks({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: { facingMode: facing, resolution: VideoPresets.h720.resolution },
      })
      tracksRef.current = tracks
      setMicOn(true)
      setCamOn(true)
      setPhase('preview')
    } catch {
      toast.error('Fikk ikke tilgang til kamera og mikrofon. Sjekk tillatelsene i nettleseren.')
    } finally {
      setBusy(false)
    }
  }

  // Attach the local camera whenever the preview element is on screen.
  useEffect(() => {
    const el = videoRef.current
    const vt = videoTrack()
    if (!el || !vt || phase === 'idle') return
    vt.attach(el)
    return () => {
      vt.detach(el)
    }
  }, [phase, facing])

  async function goLive() {
    if (!title.trim()) {
      toast.error('Gi sendingen en tittel først')
      return
    }
    setPhase('connecting')
    try {
      const { id, token, url } = await sendJson<{ id: number; token: string; url: string }>('/api/live', 'POST', {
        title,
        kind,
        channelSlug: simulcast || null,
      })
      broadcastIdRef.current = id
      const room = new Room({ dynacast: true, adaptiveStream: false })
      roomRef.current = room
      await room.connect(url, token)
      for (const t of tracksRef.current) {
        await room.localParticipant.publishTrack(t, t.kind === Track.Kind.Video ? { simulcast: true } : {})
      }
      wakeLockRef.current = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null
      setPhase('live')
      refresh()
      toast.success('Du er på lufta')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Kunne ikke starte sendingen')
      roomRef.current?.disconnect()
      roomRef.current = null
      if (broadcastIdRef.current != null) {
        sendJson('/api/live', 'PATCH', { id: broadcastIdRef.current, action: 'end' }).catch(() => {})
        broadcastIdRef.current = null
      }
      setPhase('preview')
    }
  }

  async function endBroadcast(id = broadcastIdRef.current) {
    setBusy(true)
    try {
      if (id != null) await sendJson('/api/live', 'PATCH', { id, action: 'end' })
    } catch {
      // The heartbeat timeout ends it server-side anyway.
    } finally {
      roomRef.current?.disconnect()
      roomRef.current = null
      broadcastIdRef.current = null
      wakeLockRef.current?.release().catch(() => {})
      wakeLockRef.current = null
      stopTracks()
      setPhase('idle')
      setBusy(false)
      refresh()
    }
  }

  function cancelPreview() {
    stopTracks()
    setPhase('idle')
  }

  async function flipCamera() {
    const next: Facing = facing === 'user' ? 'environment' : 'user'
    try {
      await videoTrack()?.restartTrack({ facingMode: next, resolution: VideoPresets.h720.resolution })
      setFacing(next)
    } catch {
      toast.error('Fant ikke et annet kamera')
    }
  }

  async function toggleMic() {
    const t = audioTrack()
    if (!t) return
    if (micOn) await t.mute()
    else await t.unmute()
    setMicOn(!micOn)
  }

  async function toggleCam() {
    const t = videoTrack()
    if (!t) return
    if (camOn) await t.mute()
    else await t.unmute()
    setCamOn(!camOn)
  }

  async function changeSimulcast(next: string) {
    setSimulcast(next)
    if (phase === 'live' && broadcastIdRef.current != null) {
      try {
        await sendJson('/api/live', 'PATCH', { id: broadcastIdRef.current, action: 'simulcast', channelSlug: next || null })
        refresh()
        toast(next ? 'Sendes nå på radio også' : 'Sendes ikke lenger på radio')
      } catch {
        toast.error('Kunne ikke endre radiokanal')
      }
    }
  }

  useEffect(() => {
    if (phase !== 'live') return
    const id = setInterval(() => {
      if (broadcastIdRef.current == null) return
      sendJson('/api/live', 'PATCH', { id: broadcastIdRef.current, action: 'heartbeat' }).catch((err) => {
        if (err instanceof Error && /avsluttet/i.test(err.message)) {
          toast('Sendingen ble avsluttet')
          endBroadcast(null)
        }
      })
    }, HEARTBEAT_MS)
    const onVisible = async () => {
      if (document.visibilityState === 'visible' && !wakeLockRef.current) {
        wakeLockRef.current = (await navigator.wakeLock?.request('screen').catch(() => null)) ?? null
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', onVisible)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  useEffect(() => {
    return () => {
      roomRef.current?.disconnect()
      tracksRef.current.forEach((t) => t.stop())
      wakeLockRef.current?.release().catch(() => {})
    }
  }, [])

  const otherBroadcast = broadcast && broadcast.id !== broadcastIdRef.current ? broadcast : null
  const locked = phase === 'connecting' || phase === 'live'

  return (
    <section aria-labelledby="live-video-heading" className="flex flex-col gap-4 rounded-2xl border bg-card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="live-video-heading" className="flex items-center gap-2 text-base font-semibold">
            <Video className="size-4" aria-hidden="true" />
            Direktesending med video
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
            Send nyheter eller podkast direkte fra kamera og mikrofon. Alle lyttere kan se og høre på.
          </p>
        </div>
        {phase === 'live' && <LiveBadge className="shrink-0" />}
      </div>

      {!configured && (
        <p className="rounded-md bg-notice p-3 text-sm font-medium text-notice-foreground">
          Direktesending er ikke satt opp ennå. Legg inn LiveKit-nøklene under Vars i innstillingene.
        </p>
      )}

      {otherBroadcast && phase === 'idle' && (
        <div className="flex flex-col gap-3 rounded-md bg-secondary p-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">
            <span className="font-semibold">«{otherBroadcast.title}»</span> er på lufta fra en annen enhet.
          </p>
          <button
            type="button"
            onClick={() => endBroadcast(otherBroadcast.id)}
            disabled={busy}
            className="min-h-11 rounded-md border bg-card px-4 text-sm font-medium transition-colors hover:bg-background disabled:opacity-50"
          >
            Avslutt den sendingen
          </button>
        </div>
      )}

      {phase !== 'idle' && (
        <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-foreground">
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={cn('size-full object-cover', facing === 'user' && '-scale-x-100', !camOn && 'opacity-0')}
          />
          {!camOn && (
            <div className="absolute inset-0 flex items-center justify-center text-sm text-background">
              Kameraet er av
            </div>
          )}
          <div className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-3 p-3">
            <PreviewButton onClick={toggleMic} label={micOn ? 'Slå av mikrofon' : 'Slå på mikrofon'} active={!micOn}>
              {micOn ? <Mic className="size-5" aria-hidden="true" /> : <MicOff className="size-5" aria-hidden="true" />}
            </PreviewButton>
            <PreviewButton onClick={toggleCam} label={camOn ? 'Slå av kamera' : 'Slå på kamera'} active={!camOn}>
              {camOn ? <Camera className="size-5" aria-hidden="true" /> : <CameraOff className="size-5" aria-hidden="true" />}
            </PreviewButton>
            <PreviewButton onClick={flipCamera} label="Bytt kamera">
              <SwitchCamera className="size-5" aria-hidden="true" />
            </PreviewButton>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Tittel</span>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            disabled={locked}
            placeholder="F.eks. Kveldsnytt eller Ukas podkast"
            className="min-h-11 rounded-md border bg-background px-3 text-base disabled:opacity-60"
          />
        </label>

        <fieldset className="flex flex-col gap-1.5" disabled={locked}>
          <legend className="mb-1.5 text-sm font-medium">Type sending</legend>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { value: 'news', label: 'Nyheter', Icon: Tv },
                { value: 'podcast', label: 'Podkast', Icon: Mic },
              ] as const
            ).map(({ value, label, Icon }) => (
              <button
                key={value}
                type="button"
                aria-pressed={kind === value}
                onClick={() => setKind(value)}
                className={cn(
                  'flex min-h-11 items-center justify-center gap-2 rounded-md border text-sm font-medium transition-colors disabled:opacity-60',
                  kind === value ? 'border-foreground bg-accent text-accent-foreground' : 'bg-background hover:bg-secondary',
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
        </fieldset>

        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Send lyden på radio også</span>
          <select
            value={simulcast}
            onChange={(e) => changeSimulcast(e.target.value)}
            disabled={phase === 'connecting'}
            className="min-h-11 rounded-md border bg-background px-3 text-base"
          >
            <option value="">Nei, bare video</option>
            {channels.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.frequency} · {c.name}
              </option>
            ))}
          </select>
          <span className="text-xs leading-relaxed text-muted-foreground">
            Lyttere på kanalen hører sendingen i stedet for musikken så lenge du er på lufta.
          </span>
        </label>
      </div>

      {phase === 'idle' && (
        <button
          type="button"
          onClick={startPreview}
          disabled={busy || !configured}
          className="flex min-h-12 items-center justify-center gap-2 rounded-md bg-foreground text-sm font-semibold text-background transition-opacity disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Camera className="size-4" aria-hidden="true" />}
          Start kamera
        </button>
      )}

      {phase === 'preview' && (
        <div className="grid grid-cols-[auto_1fr] gap-2">
          <button
            type="button"
            onClick={cancelPreview}
            className="min-h-12 rounded-md border px-4 text-sm font-medium transition-colors hover:bg-secondary"
          >
            Avbryt
          </button>
          <button
            type="button"
            onClick={goLive}
            className="flex min-h-12 items-center justify-center gap-2 rounded-md bg-destructive text-sm font-bold text-primary-foreground transition-transform active:scale-[0.98]"
          >
            <span className="size-2 rounded-full bg-primary-foreground" aria-hidden="true" />
            Gå direkte
          </button>
        </div>
      )}

      {phase === 'connecting' && (
        <div className="flex min-h-12 items-center justify-center gap-2 rounded-md bg-secondary text-sm font-medium">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Kobler til…
        </div>
      )}

      {phase === 'live' && (
        <button
          type="button"
          onClick={() => endBroadcast()}
          disabled={busy}
          className="flex min-h-12 items-center justify-center gap-2 rounded-md border-2 border-destructive text-sm font-bold text-destructive transition-colors hover:bg-destructive hover:text-primary-foreground disabled:opacity-50"
        >
          Avslutt sendingen
        </button>
      )}
    </section>
  )
}

function PreviewButton({
  onClick,
  label,
  active,
  children,
}: {
  onClick: () => void
  label: string
  active?: boolean
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className={cn(
        'flex size-11 items-center justify-center rounded-full backdrop-blur transition-colors',
        active ? 'bg-destructive text-primary-foreground' : 'bg-foreground/60 text-background hover:bg-foreground/80',
      )}
    >
      {children}
    </button>
  )
}
