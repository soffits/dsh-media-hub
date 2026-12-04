import { fetchResumable } from './resumable.js'
import { failureText, fill, h, Icon, IconButton, networkText, Pending, React } from './ui.js'

const CACHE = 'media-hub-books'

export function installedOnIos() {
  const nav = globalThis.navigator
  const ios = /iPhone|iPad|iPod/.test(nav?.userAgent ?? '') || (nav?.platform === 'MacIntel' && nav?.maxTouchPoints > 1)
  const installed = globalThis.matchMedia?.('(display-mode: standalone)').matches === true || nav?.standalone === true
  return ios && installed && typeof nav.share === 'function'
}

const copies = new Map()
const listeners = new Set()
const put = (id, copy) => {
  copies.set(id, copy)
  for (const listener of listeners) listener()
}
const cache = () => (globalThis.caches ? caches.open(CACHE) : Promise.resolve(null))
const toFile = (entry, blob) => new File([blob], entry.name || `book.${entry.format}`, { type: blob.type || 'application/octet-stream' })

async function look(entry, link) {
  put(entry.entry, { step: 'checking' })
  const hit = await cache().then(store => store?.match(link)).catch(() => undefined)
  put(entry.entry, hit ? { step: 'here', file: toFile(entry, await hit.blob()) } : { step: 'absent' })
}

async function download(t, entry, link) {
  const id = entry.entry
  put(id, { step: 'downloading', fraction: null })
  try {
    const blob = await fetchResumable(link, {
      bytes: entry.bytes ?? 0,
      refusal: status => failureText(null, status),
      onProgress: fraction => put(id, { step: 'downloading', fraction }),
    }).catch((error) => { throw error instanceof TypeError ? new Error(networkText(error)) : error })
    const file = toFile(entry, blob)
    if (navigator.canShare?.({ files: [file] }) === false) throw new Error(t('book.cannotShare'))
    const store = await cache().catch(() => null)
    await store?.put(link, new Response(blob, { headers: { 'content-type': blob.type } }))
    put(id, { step: 'here', file })
  } catch (error) {
    put(id, { step: 'failed', message: error?.message ?? String(error) })
  }
}

export async function removeDeviceCopy(entry, link) {
  if (!copies.has(entry.entry)) return
  await cache().then(store => store?.delete(link)).catch(() => undefined)
  put(entry.entry, { step: 'absent' })
}

export function useDeviceCopy(entry, link) {
  const [, redraw] = React.useState(0)
  React.useEffect(() => {
    const listener = () => redraw(n => n + 1)
    listeners.add(listener)
    if (installedOnIos() && !copies.has(entry.entry)) look(entry, link)
    return () => { listeners.delete(listener) }
  }, [entry.entry])
  return copies.get(entry.entry) ?? { step: 'checking' }
}

export function DeviceCopy({ t, entry, link }) {
  const name = fill(t('book.save'), { format: entry.format.toUpperCase() })
  if (!installedOnIos()) return h(IconButton, { label: name, icon: Icon.Download, primary: true, href: link, download: entry.name ?? '' })
  return h(InstalledCopy, { t, entry, link, name })
}

function InstalledCopy({ t, entry, link, name }) {
  const copy = useDeviceCopy(entry, link)
  const [shareError, setShareError] = React.useState(null)
  const share = () => {
    setShareError(null)
    navigator.share({ files: [copy.file] }).catch(error => { if (error?.name !== 'AbortError') setShareError(error?.message ?? String(error)) })
  }
  const toShareSheet = {
    checking: () => h(Pending, { label: name }),
    downloading: () => h(Pending, { label: t('book.toDevice'), figure: copy.fraction === null ? null : `${Math.round(copy.fraction * 100)}%` }),
    here: () => h(IconButton, { label: t('book.shareTo'), icon: Icon.Share, primary: true, onClick: share }),
  }[copy.step] ?? (() => h(IconButton, { label: name, icon: Icon.Download, primary: true, onClick: () => download(t, entry, link) }))
  const failure = copy.step === 'failed' ? copy.message : shareError
  return h(React.Fragment, null,
    toShareSheet(),
    h(IconButton, { label: t('book.openInSafari'), icon: Icon.Compass, href: `x-safari-${new URL(link, document.baseURI).href}` }),
    failure && h('span', { className: 'vsync-error', role: 'alert' }, failure))
}
