import { createWriteStream, type WriteStream } from 'node:fs'
import { join } from 'node:path'
import { getPaths } from './paths'

type Level = 'debug' | 'info' | 'warn' | 'error'

const LEVELS: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 }

class Logger {
  private stream: WriteStream | null = null
  private minLevel: Level = 'info'
  private scope: string

  constructor(scope: string) {
    this.scope = scope
  }

  setLevel(level: Level): void {
    this.minLevel = level
  }

  private ensureStream(): WriteStream {
    if (!this.stream) {
      const file = join(getPaths().logDir, 'clippa.log')
      this.stream = createWriteStream(file, { flags: 'a' })
    }
    return this.stream
  }

  private write(level: Level, msg: string, extra?: unknown): void {
    if (LEVELS[level] < LEVELS[this.minLevel]) return
    const line = JSON.stringify({
      t: new Date().toISOString(),
      level,
      scope: this.scope,
      msg,
      extra: extra === undefined ? undefined : safe(extra)
    })
    this.ensureStream().write(line + '\n')
    const console_: Console = globalThis.console
    const fn = level === 'error' ? console_.error : level === 'warn' ? console_.warn : console_.log
    fn.call(console_, `[${this.scope}] ${msg}`, extra ?? '')
  }

  child(sub: string): Logger {
    return new Logger(`${this.scope}:${sub}`)
  }

  debug(msg: string, extra?: unknown): void { this.write('debug', msg, extra) }
  info(msg: string, extra?: unknown): void { this.write('info', msg, extra) }
  warn(msg: string, extra?: unknown): void { this.write('warn', msg, extra) }
  error(msg: string, extra?: unknown): void { this.write('error', msg, extra) }
}

function safe(v: unknown): unknown {
  try {
    if (v instanceof Error) return { name: v.name, message: v.message, stack: v.stack }
    return JSON.parse(JSON.stringify(v))
  } catch {
    return String(v)
  }
}

export const rootLogger = new Logger('clippa')
export function logger(scope: string): Logger {
  return rootLogger.child(scope)
}
