import { DiscoverView } from './discover-view.js'
import { LibrarySection } from './library-view.js'
import { clearNav, readNav, TABS, writeNav } from './nav.js'
import { RoomView } from './room-view.js'
import { WatchingTab, withNews } from './watching-view.js'
import { Changes, K, Known, P, api, h, React, setWords } from './ui.js'

const PUSHED = 'vsyncPushed'

function useNav() {
  const [nav, setNav] = React.useState(() => readNav(location.search))
  const current = React.useRef(nav)
  React.useEffect(() => {
    const restore = () => { current.current = readNav(location.search); setNav(current.current) }
    window.addEventListener('popstate', restore)
    return () => {
      window.removeEventListener('popstate', restore)
      history.replaceState(history.state, '', `${location.pathname}${clearNav(location.search)}${location.hash}`)
    }
  }, [])
  const go = React.useCallback((patch, { replace = false } = {}) => {
    const next = { ...current.current, ...patch }
    const before = current.current
    if (next.tab === before.tab && next.source === before.source && next.kind === before.kind && next.work === before.work) return
    const push = !replace && (next.tab !== before.tab || next.work !== before.work)
    history[push ? 'pushState' : 'replaceState'](push ? { ...history.state, [PUSHED]: true } : history.state, '', `${location.pathname}${writeNav(location.search, next)}${location.hash}`)
    current.current = next
    setNav(next)
  }, [])
  return [nav, go]
}

function Home({ t, nav, go, onOpen, rooms, library, load }) {
  const [visitedDiscover, setVisitedDiscover] = React.useState(nav.tab === 'discover')
  React.useEffect(() => { if (nav.tab === 'discover') setVisitedDiscover(true) }, [nav.tab])

  React.useEffect(() => { load() }, [load])

  const count = tab => (tab === 'watching' && (rooms?.length ?? 0) + withNews(library).length > 0 ? (rooms?.length ?? 0) + withNews(library).length : null)

  return h('div', { className: 'vsync-scroll' },
    h('div', { className: 'vsync-content' },
      h('header', { className: 'vsync-heading' },
        h('h1', null, t('title')),
        h('p', { className: 'vsync-note' }, t('note'))),
      h(P.SegmentedTabs, {
        className: 'vsync-pageTabs',
        label: t('title'),
        value: nav.tab,
        onChange: tab => go({ tab }),
        items: TABS.map(tab => ({
          value: tab,
          id: `vsync-tab-${tab}`,
          panelId: `vsync-panel-${tab}`,
          label: [t(`tab.${tab}`), count(tab) !== null && h(P.Tag, { key: 'n', tone: 'quiet', className: 'vsync-tabCount' }, count(tab))],
        })),
      }),
      nav.tab === 'watching' && h('div', { id: 'vsync-panel-watching', role: 'tabpanel', 'aria-labelledby': 'vsync-tab-watching' },
        h(WatchingTab, { t, rooms, library, onOpen, onChanged: load, onGo: tab => go({ tab }), onOpenWork: (source, work) => go({ tab: 'discover', source, kind: work.kind ?? null, work: work.id }) })),
      nav.tab === 'library' && h('div', { id: 'vsync-panel-library', role: 'tabpanel', 'aria-labelledby': 'vsync-tab-library' },
        h(LibrarySection, { t, library, onOpen, onChanged: load, onOpenWork: (source, work) => go({ tab: 'discover', source, kind: work.kind ?? null, work: work.id }) })),
      visitedDiscover && h('div', { id: 'vsync-panel-discover', role: 'tabpanel', 'aria-labelledby': 'vsync-tab-discover', hidden: nav.tab !== 'discover' },
        h(DiscoverView, { t, nav, onNav: go, onOpen, onSaved: load, onBack: () => (history.state?.[PUSHED] ? history.back() : go({ work: null }, { replace: true })) }))))
}

export function Page({ t, initialRoom, onRoom }) {
  setWords(t)
  const [roomId, setRoomId] = React.useState(initialRoom)
  React.useEffect(() => { onRoom(roomId) }, [roomId, onRoom])
  const [nav, go] = useNav()
  const [rooms, setRooms] = React.useState(undefined)
  const [library, setLibrary] = React.useState(null)

  const load = React.useCallback(async () => {
    const [list, lib] = await Promise.all([api('rooms'), api('library')])
    if (list.rooms) setRooms(list.rooms.filter(room => room.together))
    if (lib.shows) setLibrary(lib)
  }, [])

  const [shelf, setShelf] = React.useState(0)
  const [discover, setDiscover] = React.useState(0)
  const [shows, setShows] = React.useState(0)
  const stream = K.useEventStream('api/media-hub/events', (message) => {
    if (message.what?.includes('shelf')) setShelf(count => count + 1)
    if (message.what?.includes('discover')) setDiscover(count => count + 1)
    if (message.what?.includes('library')) setShows(count => count + 1)
    if (message.what?.some(kind => kind === 'library' || kind === 'rooms')) load()
  })
  React.useEffect(() => { if (stream === 'live') { load(); setShelf(count => count + 1) } }, [stream, load])
  React.useEffect(() => { load() }, [load])

  const known = React.useMemo(() => ({ library, rooms, reload: load }), [library, rooms, load])
  const changes = React.useMemo(() => ({ shelf, discover, shows }), [shelf, discover, shows])
  return h(Changes.Provider, { value: changes }, h(Known.Provider, { value: known }, h(React.Fragment, null,
    roomId === null
      ? h(Home, { t, nav, go, onOpen: setRoomId, rooms, library, load })
      : h(RoomView, { key: roomId, t, roomId, onLeave: () => setRoomId(null), onOpen: setRoomId }))))
}
