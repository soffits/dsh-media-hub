import { Known, React } from './ui.js'

export function lookupWork(library, rooms, sourceId, workId) {
  const show = library?.shows?.find(entry => entry.source?.source === sourceId && entry.source?.id === workId) ?? null
  const room = show === null ? null : (rooms ?? []).find(entry => entry.show === show.path) ?? null
  return { show, room }
}

export function useKnownWork(sourceId, workId) {
  const { library, rooms } = React.useContext(Known)
  return lookupWork(library, rooms, sourceId, workId)
}
