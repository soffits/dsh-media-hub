import { basename } from 'node:path'
import { codedError } from './errors.js'

export const PREFIX = 'media-hub'
export const DELIVERY_MODES = Object.freeze(['origin', 'r2'])

export function createDelivery({ mode }) {
  if (mode === 'origin') {
    return {
      mode,
      available: true,
      mediaUrl: (roomId, index, item) => `${PREFIX}/media/${roomId}/${index}/${encodeURIComponent(basename(item.file))}`,
      subtitleUrl: (roomId, index, n) => `${PREFIX}/subs/${roomId}/${index}/${n}.vtt`,
    }
  }
  if (mode === 'r2') {
    const reason = 'R2 delivery is not built yet; use delivery mode "origin".'
    const missing = () => {
      throw codedError('unsupported', reason)
    }
    return { mode, available: false, reason, mediaUrl: missing, subtitleUrl: missing }
  }
  throw codedError('invalid', `unknown delivery mode ${String(mode)}`)
}
