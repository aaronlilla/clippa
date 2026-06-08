import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'

export interface VideoPlayerHandle {
  seek(sec: number): void
  play(): void
  pause(): void
  currentTime(): number
}

interface Props {
  src: string | null
  onTimeUpdate(sec: number): void
  onDuration(sec: number): void
}

export const VideoPlayer = forwardRef<VideoPlayerHandle, Props>(function VideoPlayer(
  { src, onTimeUpdate, onDuration },
  ref
): JSX.Element {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useImperativeHandle(ref, () => ({
    seek(sec) { if (videoRef.current) videoRef.current.currentTime = sec },
    play() { void videoRef.current?.play() },
    pause() { videoRef.current?.pause() },
    currentTime() { return videoRef.current?.currentTime ?? 0 }
  }), [])

  useEffect(() => { setReady(false); setError(null) }, [src])

  if (!src) {
    return (
      <div className="aspect-video bg-surface-2 flex items-center justify-center text-neutral-500 rounded">
        <div className="text-sm">No video file yet. Download must finish first.</div>
      </div>
    )
  }

  return (
    <div className="bg-black rounded overflow-hidden">
      <video
        ref={videoRef}
        className="w-full aspect-video"
        src={src}
        controls
        preload="metadata"
        onLoadedMetadata={(e) => { onDuration(e.currentTarget.duration); setReady(true) }}
        onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
        onError={(e) => {
          const v = e.currentTarget
          const err = v.error
          const codeMap: Record<number, string> = {
            1: 'MEDIA_ERR_ABORTED',
            2: 'MEDIA_ERR_NETWORK',
            3: 'MEDIA_ERR_DECODE',
            4: 'MEDIA_ERR_SRC_NOT_SUPPORTED'
          }
          const msg = err ? `${codeMap[err.code] ?? 'unknown'}: ${err.message}` : 'unknown error'
          setError(msg)
          console.error('[video] error', { src, msg, err })
        }}
      />
      {!ready && !error && <div className="p-2 text-xs text-neutral-500">Loading…</div>}
      {error && (
        <div className="p-2 text-xs text-red-400 bg-red-900/20 border-t border-red-900/40">
          Playback error: {error} — check main-process log for <code>[clippa:media]</code> warnings.
          <div className="text-neutral-500 mt-1 break-all">src: {src}</div>
        </div>
      )}
    </div>
  )
})
