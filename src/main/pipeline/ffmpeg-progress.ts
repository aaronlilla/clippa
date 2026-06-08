/**
 * Parses ffmpeg's stderr progress output (`time=HH:MM:SS.ms`) and calls a
 * callback with a 0..1 fraction based on the known video duration.
 *
 * ffmpeg emits lines like:
 *   frame= 123 fps=25 q=5.0 size=... time=00:01:23.45 bitrate=...
 * and these can be split across data chunks. We keep a small trailing buffer
 * to handle partial matches across chunk boundaries.
 */
export interface FfmpegProgress {
  consume(chunk: Buffer | string): void
}

const TIME_RE = /time=(\d+):(\d+):(\d+(?:\.\d+)?)/g

export function parseFfmpegProgress(
  durationSec: number,
  onProgress: (pct: number) => void
): FfmpegProgress {
  let carry = ''
  let last = 0
  return {
    consume(chunk) {
      const text = carry + (typeof chunk === 'string' ? chunk : chunk.toString())
      let m: RegExpExecArray | null
      let lastIdx = 0
      TIME_RE.lastIndex = 0
      while ((m = TIME_RE.exec(text)) !== null) {
        const h = Number(m[1]), mm = Number(m[2]), ss = Number(m[3])
        const cur = h * 3600 + mm * 60 + ss
        if (durationSec > 0 && Number.isFinite(cur)) {
          const pct = Math.max(0, Math.min(1, cur / durationSec))
          // Only emit on meaningful forward progress; 0.5% minimum step avoids
          // flooding the IPC bus with thousands of progress events.
          if (pct >= last + 0.005 || pct >= 1) {
            last = pct
            onProgress(pct)
          }
        }
        lastIdx = m.index + m[0].length
      }
      // Keep just enough trailing data to catch a time= marker split across chunks.
      carry = text.slice(Math.max(lastIdx, text.length - 64))
    }
  }
}
