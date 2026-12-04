export const HAVE_FUTURE_DATA = 3
export const HAVE_ENOUGH_DATA = 4
export const READY_AHEAD_S = 3
export const LOAD_IDLE_MS = 1000
export const PRIME_AFTER_MS = 1500
export const TAP_AFTER_MS = 8000

export function bufferedAhead(ranges, at) {
  for (const [start, end] of ranges) if (start <= at + 0.05 && end > at) return end - at
  return 0
}

export function canStart({ readyState, seeking, at, duration, ranges, loadIdleMs }) {
  if (seeking || readyState < HAVE_FUTURE_DATA) return false
  if (readyState >= HAVE_ENOUGH_DATA || !fetching(loadIdleMs)) return true
  const need = Math.min(READY_AHEAD_S, Math.max(0, (Number.isFinite(duration) ? duration : Infinity) - at - 0.1))
  return bufferedAhead(ranges, at) >= need
}

export const fetching = loadIdleMs => loadIdleMs < LOAD_IDLE_MS

export function shouldPrime({ heldMs, ready, paused, loadIdleMs, primed }) {
  return !ready && paused && !primed && !fetching(loadIdleMs) && heldMs >= PRIME_AFTER_MS
}

export const offerTap = ({ loadingMs }) => loadingMs >= TAP_AFTER_MS
