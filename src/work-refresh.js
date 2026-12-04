import { createLimiter } from './limit.js'
import { snapshotOf } from './work.js'

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

export function createWorkRefresh({ source, keep, maxAgeMs = DAY_MS, retryMs = HOUR_MS, parallel = 2, now = Date.now, logger }) {
  const flying = new Set()
  const failedAt = new Map()
  const limit = createLimiter(parallel)

  return function touch(path, entry) {
    const sourceId = entry.source?.source
    const found = sourceId ? source(sourceId) : undefined
    if (found === undefined || (entry.work && now() - entry.work.at < maxAgeMs)) return
    const key = `${sourceId}\n${entry.source.id}`
    if (flying.has(key) || now() - (failedAt.get(key) ?? -Infinity) < retryMs) return
    flying.add(key)
    limit(async () => {
      try {
        keep(path, snapshotOf(await found.info(entry.source.id, { person: entry.source.person }), now()))
        failedAt.delete(key)
      } catch (error) {
        failedAt.set(key, now())
        logger.warn('no details for %s from %s: %s', path, sourceId, error.message)
      } finally {
        flying.delete(key)
      }
    })
  }
}
