import { createJsonSaver, readJson } from './json-file.js'
import { createLimiter } from './limit.js'

const DAY_MS = 86_400_000
const HOUR_MS = 3_600_000

export function createCopies({ file, changed, logger, maxAgeMs = DAY_MS, retryMs = HOUR_MS, parallel = 4, now = Date.now }) {
  const copies = new Map()
  const flying = new Map()
  const failedAt = new Map()
  const saver = createJsonSaver(file, logger)
  const loaded = readJson(file, { logger }).then(({ value }) => { for (const [key, copy] of Object.entries(value ?? {})) copies.set(key, copy) })

  function save() {
    return saver.save(Object.fromEntries(copies))
  }

  const limit = createLimiter(parallel)

  function ask(key, produce) {
    let settled
    flying.set(key, new Promise((resolve) => { settled = resolve }))
    limit(async () => {
      try {
        copies.set(key, { at: now(), value: await produce() })
        failedAt.delete(key)
        await save()
        changed()
      } catch (error) {
        failedAt.set(key, now())
        logger.warn('no new copy of %s: %s', key, error.message)
        changed()
      } finally {
        flying.delete(key)
        settled()
      }
    })
  }

  return {
    async ensure(key, produce) {
      const first = await this.get(key, produce)
      if (first.value !== null || !flying.has(key)) return first
      await flying.get(key)
      return this.get(key, produce)
    },

    async get(key, produce) {
      await loaded
      const copy = copies.get(key)
      const old = copy === undefined || now() - copy.at >= maxAgeMs
      if (old && !flying.has(key) && now() - (failedAt.get(key) ?? -Infinity) >= retryMs) ask(key, produce)
      return { at: copy?.at ?? null, value: copy?.value ?? null, loading: copy === undefined && flying.has(key), failed: copy === undefined && failedAt.has(key) }
    },
  }
}
