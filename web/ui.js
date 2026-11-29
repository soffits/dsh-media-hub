import { captionName, parseCaption } from './captions.js'
import { fill } from './format.js'
import { pick } from './i18n.js'

export let React
export let h
export let Changes
export let Known
export let P
export let K

export function init(react, { primitives, kit }) {
  React = react
  h = react.createElement
  P = primitives
  K = kit
  Changes = react.createContext({ shelf: 0, discover: 0 })
  Known = react.createContext({ library: null, rooms: undefined, reload: () => {} })
}

export const Btn = ({ variant = 'outline', size = 'sm', className, ...rest }) => h(P.Button, { variant, size, className: className ? `${K.TOUCH} ${className}` : K.TOUCH, ...rest })

export const base = () => new URL('media-hub/', document.baseURI)
export const LINK_PARAM = 'media-room'

let words = null
export function setWords(t) { words = t }

export function failureText(error, status) {
  if (words !== null && error?.reason) return words(`error.${error.reason}`)
  if (typeof error?.message === 'string' && error.message !== '') return error.message
  return words === null ? `HTTP ${status}` : fill(words('error.status'), { status })
}

export const networkText = error => (words === null ? error.message : words('error.network'))

async function request(url, init = {}) {
  try {
    const response = await fetch(url, init.body === undefined ? init : { ...init, headers: { 'content-type': 'application/json' } })
    const data = await response.json().catch(() => ({}))
    if (!response.ok) return { error: failureText(data.error, response.status), code: data.error?.code, reason: data.error?.reason ?? null, ...(data.error?.points ? { points: data.error.points } : {}) }
    return data
  } catch (error) {
    return { error: networkText(error) }
  }
}

export const api = (path, init = {}) => request(new URL(`api/${path}`, base()), init)

export const post = (path, body) => api(path, { method: 'POST', body: JSON.stringify(body) })

const personUrl = path => new URL(`api/media-hub/${path}`, document.baseURI)
export const asPerson = (path, body, init = {}) => request(personUrl(path), body === undefined ? init : { ...init, method: 'POST', body: JSON.stringify(body) })

let points = null
export function setPoints(value) { points = value }

export async function asPersonPaying(path, body) {
  const offered = new Set()
  for (;;) {
    const answer = await asPerson(path, body)
    if (answer.code !== 'points' || !answer.points || points?.available() !== true || offered.has(answer.points.item)) return answer
    offered.add(answer.points.item)
    if (!(await points.offer(answer.points).catch(() => false))) return { declined: true }
  }
}

export const shelfUrl = (path = '') => personUrl(`shelf${path}`)
export const shelf = (path = '', body) => request(shelfUrl(path), body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) })

let chat = null
export function setChat(value) { chat = value }
export const canChat = () => chat?.available() === true

export function chatAbout({ title, lines, context }) {
  return chat?.start({ title, lines: lines.filter(Boolean), context })
}
export const query = values => new URLSearchParams(values).toString()

let profileRequest
export function profile() {
  profileRequest ??= fetch(new URL('_dsh-oidc/session', document.baseURI))
    .then(r => (r.ok ? r.json() : null))
    .then(d => ({ name: (d && (d.name || d.username)) || null, picture: (d && (d.picture || d.avatar || d.avatar_url)) || null }), () => ({ name: null, picture: null }))
  return profileRequest
}

export const displayName = fallback => profile().then(({ name }) => name || fallback)

export function nameOf(t, key, label) {
  const configured = pick(label, t.language).trim()
  if (configured !== '') return configured
  const own = t(key)
  return own === key ? '' : own
}

export { fill }

export const fillNodes = (template, values) => template.split(/(\{\w+\})/).filter(Boolean).map((part, n) => {
  const key = /^\{(\w+)\}$/.exec(part)?.[1]
  return key !== undefined && key in values ? h(React.Fragment, { key: n }, values[key]) : part
})

export function plural(t, key, n) {
  const exact = `${key}.${new Intl.PluralRules(t.language).select(n)}`
  const text = t(exact)
  return fill(text === exact ? t(`${key}.other`) : text, { n })
}

export function clock(seconds) {
  const s = Math.max(0, Math.floor(seconds ?? 0))
  const hh = Math.floor(s / 3600)
  const mm = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return hh > 0 ? `${hh}:${String(mm).padStart(2, '0')}:${ss}` : `${mm}:${ss}`
}

const BYTE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte']
export function bytes(t, value) {
  let n = Math.max(0, value ?? 0)
  let unit = 0
  while (n >= 1000 && unit < BYTE_UNITS.length - 1) {
    n /= 1000
    unit += 1
  }
  const digits = n >= 10 || unit === 0 ? 0 : 1
  return new Intl.NumberFormat(t.language, { style: 'unit', unit: BYTE_UNITS[unit], unitDisplay: unit === 0 ? 'narrow' : 'short', maximumFractionDigits: digits }).format(n)
}

export function captionText(t, label) {
  const name = captionName(label)
  return parseCaption(label).auto ? fill(t('caption.auto'), { name }) : name
}

export function languageName(t, code) {
  if (!code) return ''
  try {
    return new Intl.DisplayNames([t.language], { type: 'language', fallback: 'none' }).of(code) ?? code
  } catch {
    return code
  }
}

export const progressFraction = progress => (Number.isFinite(progress?.fraction) ? progress.fraction : null)

export function progressText(t, progress) {
  const fraction = progressFraction(progress)
  const percent = fraction === null ? null : Math.floor(fraction * 100)
  if (progress?.step !== 'download') return percent === null ? t('room.preparing') : fill(t('room.preparingProgress'), { n: percent })
  const parts = [percent === null ? t('progress.downloading') : fill(t('progress.downloadingPercent'), { n: percent })]
  if (progress.total) parts.push(fill(t('progress.of'), { done: bytes(t, progress.done), total: bytes(t, progress.total) }))
  else if (progress.done) parts.push(bytes(t, progress.done))
  if (progress.speed) parts.push(fill(t('progress.speed'), { speed: bytes(t, progress.speed) }))
  if (Number.isFinite(progress.eta)) parts.push(fill(t('progress.left'), { time: clock(progress.eta) }))
  return parts.map(part => part.replace(/ /g, '\u00a0')).join(' · ')
}

export const ProgressBar = ({ progress }) => (progressFraction(progress) === null ? null : h('progress', { className: 'vsync-progress', max: 1, value: progressFraction(progress) }))

export const EPISODE_BYTES = { drama: 15e6, audio: 8e6 }

export const DAY_MS = 86_400_000
export const day = (t, ms) => new Intl.DateTimeFormat(t.language, { month: 'short', day: 'numeric' }).format(new Date(ms))
export const time = (t, ms) => new Intl.DateTimeFormat(t.language, { hour: '2-digit', minute: '2-digit' }).format(new Date(ms))

export const roomLink = id => `${location.origin}${location.pathname}?${LINK_PARAM}=${encodeURIComponent(id)}`

export async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    window.prompt(label, text)
    return false
  }
}

const svg = (size, ...children) => h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, focusable: 'false' }, ...children)
const stroke = { stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round' }
export const Icon = {
  Film: ({ size = 16 }) => svg(size, h('rect', { x: 2, y: 3, width: 12, height: 10, rx: 1.5, ...stroke }), h('path', { d: 'M5 3v10M11 3v10M2 6h3M2 10h3M11 6h3M11 10h3', ...stroke })),
  Audio: ({ size = 16 }) => svg(size, h('path', { d: 'M3 9.5V8a5 5 0 0 1 10 0v1.5', ...stroke }), h('rect', { x: 2.5, y: 9, width: 2.5, height: 4, rx: 1, ...stroke }), h('rect', { x: 11, y: 9, width: 2.5, height: 4, rx: 1, ...stroke })),
  Back: ({ size = 16 }) => svg(size, h('path', { d: 'M10 3.5 5.5 8l4.5 4.5', ...stroke })),
  Link: ({ size = 16 }) => svg(size, h('path', { d: 'M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2-2a2.6 2.6 0 0 0-3.7-3.7l-.6.6M9.2 6.8a2.6 2.6 0 0 0-3.7 0l-2 2a2.6 2.6 0 0 0 3.7 3.7l.6-.6', ...stroke })),
  Close: ({ size = 16 }) => svg(size, h('path', { d: 'M4 4l8 8M12 4l-8 8', ...stroke })),
  Search: ({ size = 16 }) => svg(size, h('circle', { cx: 7, cy: 7, r: 4.25, ...stroke }), h('path', { d: 'm10.2 10.2 3.3 3.3', ...stroke })),
  More: ({ size = 16 }) => svg(size, ...[4, 8, 12].map(x => h('circle', { key: x, cx: x, cy: 8, r: 1, fill: 'currentColor' }))),
  Chat: ({ size = 16 }) => svg(size, h('path', { d: 'M3 4.5A1.5 1.5 0 0 1 4.5 3h7A1.5 1.5 0 0 1 13 4.5v5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.5V11h.5A1.5 1.5 0 0 1 3 9.5Z', ...stroke })),
  Download: ({ size = 16 }) => svg(size, h('path', { d: 'M8 2.5v8M4.75 7.5 8 10.75l3.25-3.25M3 13.5h10', ...stroke })),
  Book: ({ size = 16 }) => svg(size, h('path', { d: 'M3 3.5A1.5 1.5 0 0 1 4.5 2H13v10H4.5A1.5 1.5 0 0 0 3 13.5Zm0 10A1.5 1.5 0 0 0 4.5 15H13v-3', ...stroke })),
  Share: ({ size = 16 }) => svg(size, h('path', { d: 'M5.5 6.5h-1v7h7v-7h-1M8 9.5v-7M5.75 4.75 8 2.5l2.25 2.25', ...stroke })),
  Compass: ({ size = 16 }) => svg(size, h('circle', { cx: 8, cy: 8, r: 6, ...stroke }), h('path', { d: 'M10.5 5.5 9.1 9.1 5.5 10.5 6.9 6.9z', ...stroke })),
  Play: ({ size = 16 }) => svg(size, h('path', { d: 'M5.5 3.25v9.5L12.5 8Z', ...stroke })),
  Plus: ({ size = 16 }) => svg(size, h('path', { d: 'M8 3v10M3 8h10', ...stroke })),
  Retry: ({ size = 16 }) => svg(size, h('path', { d: 'M12.5 8a4.5 4.5 0 1 1-1.3-3.2M12.5 2.5v2.75H9.75', ...stroke })),
  Check: ({ size = 16 }) => svg(size, h('path', { d: 'M3.5 8.5 6.5 11.5 12.5 4.5', ...stroke })),
  Danmaku: ({ size = 16 }) => svg(size, h('rect', { x: 1.75, y: 3, width: 12.5, height: 10, rx: 2, ...stroke }), h('path', { d: 'M4.5 6.5h4M7 9.5h4.5', ...stroke })),
  Settings: ({ size = 16 }) => svg(size, h('path', { d: 'M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6', ...stroke }), h('circle', { cx: 10, cy: 4.5, r: 1.5, ...stroke }), h('circle', { cx: 6, cy: 11.5, r: 1.5, ...stroke })),
  Expand: ({ size = 16 }) => svg(size, h('path', { d: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10', ...stroke })),
  Shrink: ({ size = 16 }) => svg(size, h('path', { d: 'M6 2.5V6H2.5M13.5 6H10V2.5M10 13.5V10h3.5M2.5 10H6v3.5', ...stroke })),
  Chevron: ({ size = 16, open = false }) => svg(size, h('path', { d: open ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4', ...stroke })),
}

export const Spinner = () => h('span', { className: 'vsync-spinner', 'aria-hidden': true })

export const IconButton = ({ label, icon, primary = false, onClick, href, download, disabled = false }) => h(href ? 'a' : 'button', {
  ...(href ? { href, download } : { type: 'button', onClick, disabled }),
  className: `vsync-icon${primary ? ' vsync-iconMain' : ''}`, title: label, 'aria-label': label,
}, h(icon))

export const Pending = ({ label, figure = null }) => h('span', { className: 'vsync-pending', role: 'status', title: label, 'aria-label': label }, h(Spinner), figure)

export function watchMark(t, watch, current = false) {
  if (current || watch === null || watch === undefined) return { state: 'none', bar: null, note: null }
  if (watch.finished) return { state: 'watched', bar: null, note: h('span', { className: 'vsync-watchCheck', title: t('watch.watched'), 'aria-label': t('watch.watched') }, h(Icon.Check, { size: 14 })) }
  if (!(watch.position > 0)) return { state: 'none', bar: null, note: null }
  const share = watch.duration > 0 ? Math.min(1, watch.position / watch.duration) : null
  return {
    state: 'partial',
    bar: share === null ? null : h('span', { className: 'vsync-watchBar', 'aria-hidden': true }, h('span', { style: { width: `${Math.max(3, share * 100)}%` } })),
    note: h('span', { className: 'vsync-episodeState' }, fill(t('watch.stoppedAt'), { time: clock(watch.position) })),
  }
}

export function Confirm({ t, question, confirmLabel, onConfirm, onCancel, danger = true }) {
  const [busy, setBusy] = React.useState(false)
  return h('span', { className: 'vsync-confirm', role: 'group' },
    h('span', { className: 'vsync-confirmText' }, question),
    h('button', { type: 'button', className: 'vsync-btn', onClick: onCancel, disabled: busy }, t('action.cancel')),
    h('button', {
      type: 'button',
      className: `vsync-btn ${danger ? 'vsync-danger' : 'vsync-primary'}`,
      disabled: busy,
      onClick: async () => {
        setBusy(true)
        await onConfirm()
        setBusy(false)
      },
    }, confirmLabel))
}

function useDismiss(open, close, root) {
  React.useEffect(() => {
    if (!open) return undefined
    const away = (event) => { if (!root.current?.contains(event.target)) close() }
    const key = (event) => { if (event.key === 'Escape') close() }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key)
    }
  }, [open])
}

export function Menu({ label, items, children, title }) {
  const [open, setOpen] = React.useState(false)
  const root = React.useRef(null)
  useDismiss(open, () => setOpen(false), root)
  return h('span', { className: 'vsync-menuWrap', ref: root },
    h('button', { type: 'button', className: children ? 'vsync-metaButton' : 'vsync-icon', 'aria-label': label, title: title ?? label, 'aria-haspopup': 'menu', 'aria-expanded': String(open), onClick: () => setOpen(!open) }, children ?? h(Icon.More)),
    open && h('div', { className: 'vsync-menu', role: 'menu' }, items.filter(Boolean).map(item => h('button', {
      key: item.label,
      type: 'button',
      role: 'menuitem',
      className: `vsync-menuItem${item.danger ? ' vsync-menuDanger' : ''}`,
      onClick: () => {
        setOpen(false)
        item.onSelect()
      },
    }, item.label))))
}

export function Popover({ label, icon, children }) {
  const [open, setOpen] = React.useState(false)
  const root = React.useRef(null)
  useDismiss(open, () => setOpen(false), root)
  return h('span', { className: 'vsync-menuWrap', ref: root },
    h('button', { type: 'button', className: 'vsync-icon', 'aria-label': label, title: label, 'aria-haspopup': 'dialog', 'aria-expanded': String(open), onClick: () => setOpen(!open) }, icon),
    open && h('div', { className: 'vsync-popover', role: 'dialog', 'aria-label': label }, children))
}

export const qualityLabel = (t, quality) => (/^\d+$/.test(quality) ? fill(t('quality.height'), { n: quality }) : t(`quality.${quality}`))
