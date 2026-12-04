import { Cover } from './details.js'
import { DeviceCopy, removeDeviceCopy, useDeviceCopy } from './device-copy.js'
import { offeredFormats } from './formats.js'
import { LibraryCard, LibraryCover } from './library-card.js'
import { Changes, Confirm, Icon, IconButton, Menu, Pending, bytes, canChat, chatAbout, fill, h, languageName, React, shelf, shelfUrl } from './ui.js'

export const FORMATS = ['', 'epub', 'pdf', 'txt', 'azw3', 'mobi']
export const SIZES = ['', '5', '20', '50', '200']

let shelfInfo = null
const loadShelf = () => {
  shelfInfo ??= shelf().then(answer => (answer.error ? (shelfInfo = null, { entries: [], convert: false, error: answer.error }) : answer))
  return shelfInfo
}
const forgetShelf = () => { shelfInfo = null }

export function BookFilters({ t, filters, languages, onChange }) {
  const [open, setOpen] = React.useState(false)
  const active = Object.values(filters).filter(value => value !== '').length
  const set = patch => onChange({ ...filters, ...patch })
  const select = (label, value, options, render, key) => h('label', { className: 'vsync-filter' },
    h('span', null, label),
    h('select', { className: 'vsync-field', value, onChange: event => set({ [key]: event.target.value }) },
      options.map(option => h('option', { key: option, value: option }, option === '' ? t('filter.any') : render(option)))))
  const year = (label, key) => h('label', { className: 'vsync-filter' },
    h('span', null, label),
    h('input', { className: 'vsync-field vsync-year', type: 'number', inputMode: 'numeric', min: 1, max: 9999, placeholder: '—', value: filters[key], onChange: event => set({ [key]: event.target.value }) }))
  return h('div', { className: 'vsync-filterBox', 'data-open': String(open) },
    h('button', { type: 'button', className: 'vsync-btn vsync-filterToggle', 'aria-expanded': String(open), onClick: () => setOpen(!open) },
      h(Icon.Chevron, { size: 12, open }), active > 0 ? fill(t('filter.labelActive'), { n: active }) : t('filter.label')),
    h('div', { className: 'vsync-filters', role: 'group', 'aria-label': t('filter.label') },
    select(t('filter.language'), filters.language, ['', ...languages], code => languageName(t, code), 'language'),
    select(t('filter.format'), filters.format, FORMATS, format => format.toUpperCase(), 'format'),
    year(t('filter.yearFrom'), 'yearFrom'),
    year(t('filter.yearTo'), 'yearTo'),
    select(t('filter.size'), filters.maxMb, SIZES, mb => fill(t('filter.upTo'), { size: bytes(t, Number(mb) * 1e6) }), 'maxMb')))
}

function bookFacts(t, book, sourceLabel) {
  return [book.author, book.year, languageName(t, book.language), book.publisher, book.origin || sourceLabel].filter(Boolean)
}

export function startChat(t, book, sourceLabel) {
  chatAbout({ title: book.title, lines: [bookFacts(t, book, sourceLabel).join(' · '), book.blurb], context: { source: book.source, id: book.id, kind: book.kind } })
}

export function ChatButton({ t, onClick }) {
  return canChat() && h('button', { type: 'button', className: 'vsync-icon vsync-ask', title: t('chat.about'), 'aria-label': t('chat.about'), onClick }, h(Icon.Chat))
}

function useEntry(entryId) {
  const changes = React.useContext(Changes)
  const [entry, setEntry] = React.useState(null)
  React.useEffect(() => {
    if (entryId === null) return undefined
    let live = true
    const read = async () => {
      const answer = await shelf()
      if (!live) return
      const found = answer.entries?.find(one => one.entry === entryId) ?? null
      setEntry(found)
      if (found?.state !== 'fetching') forgetShelf()
    }
    read()
    return () => { live = false }
  }, [entryId, changes.shelf])
  return entry
}

export const fileLink = entry => `${shelfUrl('/file').href}?entry=${encodeURIComponent(entry.entry)}`

export function BookCard({ t, source, result }) {
  const [convert, setConvert] = React.useState(false)
  React.useEffect(() => { loadShelf().then(info => setConvert(Boolean(info.convert))) }, [])
  const offered = offeredFormats(result.formats, convert)
  const [format, setFormat] = React.useState(null)
  const chosen = format ?? offered[0]?.format ?? 'epub'
  const [request, setRequest] = React.useState({ step: 'idle' })
  const entry = useEntry(request.entry ?? null)

  const download = async () => {
    setRequest({ step: 'adding' })
    const answer = await shelf('/add', { source: source.id, id: result.id, format: chosen, title: result.title, author: result.author })
    if (answer.error) return setRequest({ step: 'error', message: answer.error })
    return setRequest({ step: 'added', entry: answer.entry.entry })
  }

  let status = null
  if (request.step === 'adding' || (request.step === 'added' && (entry === null || entry.state === 'fetching'))) {
    status = h(Pending, { label: t(offered.find(one => one.format === chosen)?.converted ? 'book.converting' : 'book.fetching') })
  } else if (entry?.state === 'ready') {
    status = h(DeviceCopy, { t, entry, link: fileLink(entry) })
  } else if (entry?.state === 'failed' || request.step === 'error') {
    status = h('span', { className: 'vsync-error', role: 'alert' }, entry?.error ?? request.message)
  }

  const formatLabel = one => `${one.format.toUpperCase()}${one.bytes ? ` · ${bytes(t, one.bytes)}` : ''}${one.converted ? ` · ${t('book.converted')}` : ''}`
  return h('li', { className: 'vsync-card vsync-book' },
    h(Cover, { result: { ...result, media: 'book' } }),
    h('div', { className: 'vsync-cardBody' },
      h('div', { className: 'vsync-cardHead' }, h('span', { className: 'vsync-rowTitle' }, result.title)),
      h('span', { className: 'vsync-rowMeta' }, bookFacts(t, result, source.label).map((part, n) => h('span', { key: n }, part))),
      offered.length > 0 && h('span', { className: 'vsync-tags' }, offered.filter(one => !one.converted).map(one => h('span', { key: one.format, className: 'vsync-tag' }, formatLabel(one)))),
      result.blurb && h('span', { className: 'vsync-blurb' }, result.blurb),
      h('div', { className: 'vsync-cardFoot' },
        h('span', { className: 'vsync-actions' },
          h(ChatButton, { t, onClick: () => startChat(t, { ...result, source: source.id }, source.label) }),
          status,
          entry?.state !== 'ready' && request.step !== 'adding' && !(request.step === 'added' && entry?.state !== 'failed') && h(React.Fragment, null,
            offered.length > 1 && h('select', { className: 'vsync-field vsync-pick', 'aria-label': t('book.format'), value: chosen, onChange: event => setFormat(event.target.value) },
              offered.map(one => h('option', { key: one.format, value: one.format }, formatLabel(one)))),
            h(IconButton, { label: offered.length > 1 ? t('book.download') : fill(t('book.downloadAs'), { format: chosen.toUpperCase() }), icon: Icon.Plus, primary: true, onClick: download }))))))
}

export function useShelf() {
  const changes = React.useContext(Changes)
  const [state, setState] = React.useState(null)
  const load = React.useCallback(async () => {
    const answer = await shelf()
    setState(answer)
    return answer
  }, [])
  React.useEffect(() => { load() }, [load, changes.shelf])
  const act = async (path, entry) => {
    await shelf(path, { entry: entry.entry })
    forgetShelf()
    await load()
  }
  return { state, act }
}

export function ShelfEntry({ t, entry, onAct }) {
  const [confirming, setConfirming] = React.useState(false)
  const link = fileLink(entry)
  const copy = useDeviceCopy(entry, link)
  const act = async (path) => {
    setConfirming(false)
    if (path === '/remove') await removeDeviceCopy(entry, link)
    await onAct(path, entry)
  }
  const actions = confirming
    ? h(Confirm, { t, danger: true, question: t('shelf.deleteQuestion'), confirmLabel: t('shelf.delete'), onCancel: () => setConfirming(false), onConfirm: () => act('/remove') })
    : h('span', { className: 'vsync-actions' },
      h(ChatButton, { t, onClick: () => startChat(t, entry, entry.source) }),
      entry.state === 'fetching' && h(Pending, { label: t('book.fetching') }),
      (entry.state === 'failed' || entry.state === 'removed') && h(IconButton, { label: t('shelf.again'), icon: Icon.Retry, primary: true, onClick: () => act('/retry') }),
      entry.state === 'ready' && h(DeviceCopy, { t, entry, link }),
      h(Menu, { label: t('library.more'), items: [
        copy.step === 'here' && { label: t('book.removeFromDevice'), onSelect: () => removeDeviceCopy(entry, link) },
        { label: t('shelf.delete'), danger: true, onSelect: () => setConfirming(true) },
      ].filter(Boolean) }))
  return h(LibraryCard, {
    cover: h(LibraryCover, { pictures: [entry.cover], icon: h(Icon.Book, { size: 18 }) }),
    title: h('span', { className: 'vsync-rowTitle' }, entry.title || entry.id),
    badge: t('type.book'),
    lead: [entry.author, entry.format.toUpperCase(), entry.bytes ? bytes(t, entry.bytes) : null].filter(Boolean),
    rest: [entry.converted ? t('book.converted') : null, entry.state === 'removed' ? t('shelf.removed') : null].filter(Boolean),
    aside: entry.state === 'failed' && h('span', { className: 'vsync-error', role: 'alert' }, fill(t('shelf.failedBecause'), { reason: entry.error })),
    actions,
  })
}
