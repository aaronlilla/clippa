import type { ClippaApiShape } from './index'

declare global {
  interface Window {
    clippa: ClippaApiShape
  }
}

export {}
