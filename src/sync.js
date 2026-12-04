export const DRIFT = Object.freeze({
  ignore: 0.3,
  seek: 2,
  settle: 0.1,
  nudge: 0.05,
})

export function expectedPosition(state, serverNow) {
  let position = state.position
  if (state.playing) position += Math.max(0, serverNow - state.updatedAt) / 1000 * state.rate
  if (typeof state.duration === 'number' && state.duration > 0) position = Math.min(position, state.duration)
  return Math.max(0, position)
}

export function clockOffset(samples) {
  let best = null
  for (const { sent, received, server } of samples) {
    const rtt = received - sent
    if (!(rtt >= 0)) continue
    if (best === null || rtt < best.rtt) best = { offset: server - (sent + received) / 2, rtt }
  }
  return best
}

export function correction({ local, expected, rate, nudging = false }) {
  const drift = local - expected
  const size = Math.abs(drift)
  if (size > DRIFT.seek) return { action: 'seek', to: expected, rate, drift }
  if (size >= DRIFT.ignore || (nudging && size > DRIFT.settle)) {
    const factor = drift > 0 ? 1 - DRIFT.nudge : 1 + DRIFT.nudge
    return { action: 'rate', rate: rate * factor, drift }
  }
  return { action: 'none', rate, drift }
}

export const PRELOAD_BEFORE_END_S = 30
export const SHORT_EPISODE_S = 120

export function preloadDue({ duration, position }) {
  if (!Number.isFinite(duration) || duration <= 0) return false
  return duration <= SHORT_EPISODE_S || duration - position <= PRELOAD_BEFORE_END_S
}
