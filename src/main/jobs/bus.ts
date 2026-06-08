import { EventEmitter } from 'node:events'
import type { ClippaEvents } from '@shared/ipc'

class TypedBus extends EventEmitter {
  emitT<K extends keyof ClippaEvents>(ev: K, payload: ClippaEvents[K]): boolean {
    return this.emit(ev, payload)
  }
  onT<K extends keyof ClippaEvents>(ev: K, fn: (p: ClippaEvents[K]) => void): this {
    return this.on(ev, fn as (...args: unknown[]) => void)
  }
}

export const bus = new TypedBus()
bus.setMaxListeners(100)
