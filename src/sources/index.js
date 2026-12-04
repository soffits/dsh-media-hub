import { join } from 'node:path'
import { createCommandSource } from './command.js'
import { LINK_SOURCE, createLinkSource } from './link.js'

export const EPISODE_BYTES = Object.freeze({ drama: 15e6, audio: 8e6 })

export const MEDIA = Object.freeze(['video', 'audio', 'book'])

export const ALL_SOURCES = 'all'

export const RESERVED_IDS = Object.freeze(['local', LINK_SOURCE, ALL_SOURCES])

export function createSources(definitions, { stateDir, logger, link }) {
  const seen = new Set()
  for (const { id, kinds } of definitions) {
    if (kinds.length === 0) throw new Error(`source ${id} lists no kinds`)
    if (RESERVED_IDS.includes(id)) throw new Error(`source id ${id} is reserved`)
    if (seen.has(id)) throw new Error(`source id ${id} is listed twice`)
    seen.add(id)
  }
  return [
    ...definitions.map(definition => createCommandSource(definition, { logger, cwd: join(stateDir, definition.id) })),
    createLinkSource({ ...link, logger, cwd: join(stateDir, LINK_SOURCE) }),
  ]
}

export async function describeSources(sources) {
  const out = []
  for (const source of sources) {
    if (await source.available()) out.push({ id: source.id, label: source.label, input: source.input ?? 'search', kinds: source.kinds.map(kind => ({ ...kind, media: kind.media ?? 'video' })), filters: source.filters })
  }
  return out
}
