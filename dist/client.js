window.__ModuleLoader__.load({
  id: '@soffits/dsh-media-hub',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect } = React

    const NS = 'dsh-media-hub'
    const PANEL = 'dsh-media-hub'
    const STYLE_ID = 'dsh-media-hub'
    const LINK_PARAMS = ['media-room', 'videosync']
    const BUILD = "0883808cdfc7"
    const web = name => new URL(`media-hub/web/${BUILD}/${name}`, document.baseURI).href

    const HANDOVER = Symbol.for('@soffits/dsh-media-hub: hand-over')
    let showing = false
    let openRoom = null
    let handedSearch = null
    const reportRoom = (id) => { openRoom = id }

    function SidebarIcon({ size }) {
      const stroke = { stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round', strokeLinejoin: 'round' }
      return h('svg', { width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': true, focusable: 'false' },
        h('rect', { x: 1.75, y: 2.75, width: 12.5, height: 8.5, rx: 1.5, ...stroke }),
        h('path', { d: 'M6.9 5.3v3.4L9.7 7 6.9 5.3Z', fill: 'currentColor' }),
        h('path', { d: 'M4.5 13.6c1 .5 2.2.8 3.5.8s2.5-.3 3.5-.8', ...stroke }))
    }

    let uiActions = null
    let sourceName = () => ''
    const chat = {
      available: () => uiActions !== null,
      start: about => uiActions?.chat({ source: '@soffits/dsh-media-hub', sourceName: sourceName(), ...about }),
    }
    let pointsService = null
    const points = {
      available: () => pointsService !== null,
      offer: request => pointsService.offer(request),
    }
    let localeStore
    const activeLanguage = () => localeStore.getSnapshot().active
    const subscribeLocale = listener => localeStore.subscribe(listener)

    const getJson = (path, fallback) => fetch(new URL(path, document.baseURI))
      .then(response => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .catch((error) => {
        console.warn('[media-hub] %s: %s', path, error.message)
        return fallback
      })

    const loadStart = async () => {
      const [settings, words, { pick }] = await Promise.all([getJson('media-hub/api/settings', {}), getJson('media-hub/api/locales', {}), import(web('i18n.js'))])
      return { words, settings, pick }
    }

    const primitives = require('@deepseek-ai/dsh-client-ui-primitives')
    let kit = null
    const kitListeners = new Set()
    const kitStore = {
      set(value) { kit = value; for (const listener of kitListeners) listener() },
      subscribe(listener) { kitListeners.add(listener); return () => { kitListeners.delete(listener) } },
      get: () => kit,
    }

    let pageModule
    const loadPage = () => {
      pageModule ??= Promise.all([import(web('ui.js')), import(web('page.js')), import(web('boundary.js')), import(web('nav.js'))]).then(([ui, page, boundary, nav]) => {
        ui.init(React, { primitives, kit })
        ui.setChat(chat)
        ui.setPoints(points)
        return { Page: page.Page, Boundary: boundary.createBoundary(React), nav }
      })
      return pageModule
    }

    const restoreNav = (nav) => {
      if (handedSearch === null) return
      const search = nav.writeNav(location.search, nav.readNav(handedSearch))
      handedSearch = null
      history.replaceState(history.state, '', `${location.pathname}${search}${location.hash}`)
    }

    let linkedRoom = null
    const takeLinkedRoom = () => {
      const params = new URLSearchParams(location.search)
      const param = LINK_PARAMS.find(name => params.get(name) !== null)
      if (param === undefined) return
      linkedRoom = params.get(param)
      params.delete(param)
      const query = params.toString()
      history.replaceState(history.state, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`)
    }

    const LAYOUT_WIDTHS = [640, 767, 900]
    function useWithin() {
      const box = React.useRef(null)
      React.useLayoutEffect(() => {
        const node = box.current
        const measure = () => { node.dataset.within = LAYOUT_WIDTHS.filter(width => node.clientWidth <= width).join(' ') }
        measure()
        const observer = new ResizeObserver(measure)
        observer.observe(node)
        return () => observer.disconnect()
      }, [])
      return box
    }

    function MediaHubPage({ translate }) {
      const box = useWithin()
      const language = React.useSyncExternalStore(subscribeLocale, activeLanguage)
      const t = React.useMemo(() => Object.assign((...args) => translate(...args), { language }), [translate, language])
      const [initialRoom] = useState(() => {
        const id = linkedRoom
        linkedRoom = null
        return id
      })
      const [page, setPage] = useState(null)
      const [error, setError] = useState(null)
      const ready = React.useSyncExternalStore(kitStore.subscribe, kitStore.get) !== null
      useEffect(() => {
        showing = true
        return () => {
          showing = false
          openRoom = null
        }
      }, [])
      useEffect(() => {
        if (!ready) return undefined
        let live = true
        loadPage().then((module) => {
          if (!live) return
          restoreNav(module.nav)
          setPage(module)
        }, (reason) => {
          pageModule = undefined
          if (live) setError(reason.message)
        })
        return () => { live = false }
      }, [ready])
      return h('div', { className: 'vsync-page', ref: box },
        page !== null && h(page.Boundary, { t }, h(page.Page, { t, initialRoom, onRoom: reportRoom })),
        error && h('p', { className: 'vsync-error', role: 'alert', style: { padding: 24 } }, error))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        localeStore = ctx.locale
        sourceName = () => t('panel')
        ctx.inject(['uiKit'], (scope) => {
          scope.effect(() => {
            kitStore.set(scope.uiKit)
            return () => kitStore.set(null)
          }, 'media-hub: kit')
        })
        ctx.inject(['points'], (scope) => {
          scope.effect(() => {
            pointsService = scope.points
            return () => { pointsService = null }
          }, 'media-hub: points')
        })
        ctx.inject(['uiActions'], (scope) => {
          scope.effect(() => {
            uiActions = scope.uiActions
            const off = uiActions.registerSource({ id: '@soffits/dsh-media-hub', name: () => sourceName(), icon: SidebarIcon })
            return () => { off(); uiActions = null }
          }, 'media-hub: ask')
        })

        ctx.effect(() => {
          let live = true
          const disposers = []
          loadStart().then(({ words, settings, pick }) => {
            if (!live) return
            const styles = document.createElement('link')
            styles.id = STYLE_ID
            styles.rel = 'stylesheet'
            styles.href = web('panel.css')
            styles.dataset.plugin = '@soffits/dsh-media-hub'
            document.head.appendChild(styles)
            disposers.push(() => styles.remove())
            try {
              disposers.push(ctx.locale.register(NS, words))
            } catch (error) {
              console.warn('[media-hub] words: %s', error.message)
            }
            const label = settings.label ?? ''
            sourceName = () => pick(label, activeLanguage()).trim() || t('panel')
            disposers.push(ctx.slots.inject('main', () => ctx.slots.register({
              name: 'main',
              key: PANEL,
              locale: NS,
              inject: () => ({ translate: t }),
            }, MediaHubPage)))
            disposers.push(ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
              name: 'sidebar.panellist',
              id: PANEL,
              order: 12,
              locale: NS,
              label: () => sourceName(),
            }, SidebarIcon)))
          }, error => console.warn('[media-hub] could not load its words and settings: %s', error.message))
          return () => {
            live = false
            if (showing) globalThis[HANDOVER] = { search: location.search, room: openRoom }
            for (const dispose of disposers.reverse()) dispose()
          }
        }, 'media-hub: words, styles and entries')

        ctx.effect(() => {
          const handed = globalThis[HANDOVER]
          delete globalThis[HANDOVER]
          if (handed === undefined) takeLinkedRoom()
          else {
            linkedRoom = handed.room
            handedSearch = handed.search
          }
          let timer
          let live = true
          const open = () => {
            let tries = 0
            timer = setInterval(() => {
              const layout = ctx.get('layout')
              try {
                layout?.selectPanel(PANEL)
                if (layout) clearInterval(timer)
              } catch {
              }
              if (++tries > 50) clearInterval(timer)
            }, 100)
          }
          if (linkedRoom !== null || handed !== undefined) open()
          else import(web('nav.js')).then(({ hasNavParams }) => { if (live && hasNavParams(location.search)) open() }, () => {})
          return () => { live = false; clearInterval(timer) }
        }, 'media-hub: room link')
      },
    }
  },
})
