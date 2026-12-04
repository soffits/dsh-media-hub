import { DRIFT, clockOffset, correction, expectedPosition, preloadDue } from './sync.js'
import { canStart, offerTap, shouldPrime } from './readiness.js'
import { playsHlsNatively } from './hls-engine.js'
import { defaultCaption, parseCaption } from './captions.js'
import { DOUBLE_CLICK_MS, pictureClick } from './picture-click.js'

const TICK_MS = 500
const PING_MS = 10_000
const PING_BURST = 5
const PING_SAMPLES = 8
const SEEK_SETTLE_MS = 1500
const STALL_GRACE_MS = 1000
const READY_RESEND_MS = 2000
const START_SETTLE_MS = 1000
const TAP_EVENTS = ['touchend', 'click']
const RETRY_MS = [500, 1000, 2000, 4000, 8000]
const SEEK_DEBOUNCE_MS = 250
const QUIET_MS = 1500
const ECHO_WAIT_MS = 1500
const PAUSED_TOLERANCE_S = DRIFT.ignore
const PRIME_LIMIT_MS = 5000
const swapKeepsPlayPermission = () => !('webkitSupportsPresentationMode' in HTMLVideoElement.prototype)

function createVideoPlayer(stage, events, { base, language, trackLabel, onFullScreen }) {
  let video = null
  let hls = null
  let src = null
  let next = null
  const expect = { play: 0, pause: 0, rate: null, seekTo: null, seekUntil: 0 }
  let seekTimer = null
  let priming = false
  const progressAt = new WeakMap()

  const now = () => Date.now()
  const absolute = item => new URL(item.src, document.baseURI).href

  function makeVideo() {
    const el = document.createElement('video')
    el.className = 'vsync-media'
    el.playsInline = true
    el.preload = 'auto'
    el.controlsList?.add('nofullscreen')
    const front = () => el === video
    const reports = () => front() && !priming
    el.addEventListener('loadstart', () => progressAt.set(el, now()))
    el.addEventListener('progress', () => progressAt.set(el, now()))
    el.addEventListener('playing', () => { el.dataset.played = 'true' })
    el.addEventListener('play', () => {
      if (!reports() || now() <= expect.play) return
      events.onPlay?.(el.currentTime)
    })
    el.addEventListener('pause', () => {
      if (!reports() || el.ended || now() <= expect.pause) return
      events.onPause?.(el.currentTime)
    })
    el.addEventListener('seeking', () => {
      if (!reports()) return
      if (expect.seekTo !== null && now() <= expect.seekUntil && Math.abs(el.currentTime - expect.seekTo) < 0.5) return
      clearTimeout(seekTimer)
      events.onLocal?.()
      seekTimer = setTimeout(() => events.onSeek?.(el.currentTime), SEEK_DEBOUNCE_MS)
    })
    el.addEventListener('ratechange', () => {
      if (!reports()) return
      if (expect.rate !== null && Math.abs(el.playbackRate - expect.rate) < 1e-6) return
      events.onRate?.(el.playbackRate)
    })
    let press = null
    let clickTimer = null
    el.addEventListener('pointerdown', (event) => { press = { pointerType: event.pointerType, paused: el.paused } })
    el.addEventListener('click', (event) => {
      if (!front() || press === null) return
      const pressed = press
      const y = event.clientY - el.getBoundingClientRect().top
      clearTimeout(clickTimer)
      clickTimer = setTimeout(() => {
        if (pictureClick({ pointerType: pressed.pointerType, y, height: el.clientHeight, toggledByBrowser: el.paused !== pressed.paused }) === 'toggle') {
          if (el.paused) Promise.resolve(el.play()).catch(() => {})
          else el.pause()
        }
      }, DOUBLE_CLICK_MS)
    })
    el.addEventListener('dblclick', (event) => {
      if (!front() || press?.pointerType !== 'mouse') return
      clearTimeout(clickTimer)
      event.preventDefault()
      onFullScreen?.()
    })
    el.addEventListener('ended', () => { if (front()) events.onEnded?.() })
    el.addEventListener('loadedmetadata', () => { if (front() && Number.isFinite(el.duration)) events.onDuration?.(el.duration) })
    el.addEventListener('error', () => { if (front()) events.onError?.(el.error?.message || 'This video could not be played.') })
    return el
  }

  function addTracks(el, item) {
    for (const track of [...el.querySelectorAll('track')]) track.remove()
    const on = defaultCaption(item.subtitles.map(sub => sub.label), language)
    for (const [n, sub] of item.subtitles.entries()) {
      const track = document.createElement('track')
      const caption = parseCaption(sub.label)
      track.kind = 'subtitles'
      track.label = trackLabel(sub.label) || String(n + 1)
      if (caption.language !== null) track.srclang = caption.tag
      track.src = new URL(sub.src, document.baseURI).href
      if (n === on) track.default = true
      el.append(track)
    }
  }

  const release = (el) => {
    el.removeAttribute('src')
    el.load()
    el.remove()
  }

  function dropNext() {
    if (next !== null) release(next.video)
    next = null
  }

  video = makeVideo()
  video.controls = true
  stage.append(video)

  async function attachHls(url, startAt) {
    const { default: Hls } = await import(new URL('./hls.mjs', import.meta.url).href)
    if (!Hls.isSupported()) throw new Error('This browser cannot play HLS.')
    hls = new Hls({ startPosition: startAt })
    hls.loadSource(url)
    hls.attachMedia(video)
  }

  function swapIn(startAt) {
    const old = video
    video = next.video
    next = null
    video.controls = true
    video.className = 'vsync-media'
    video.dataset.swapped = 'true'
    video.volume = old.volume
    video.muted = old.muted
    old.replaceWith(video)
    release(old)
    if (startAt > 0) video.currentTime = startAt
    if (Number.isFinite(video.duration)) events.onDuration?.(video.duration)
  }

  const media = el => ({
    readyState: el.readyState,
    seeking: el.seeking,
    at: el.currentTime,
    duration: el.duration,
    ranges: Array.from({ length: el.buffered.length }, (_, n) => [el.buffered.start(n), el.buffered.end(n)]),
    loadIdleMs: now() - (progressAt.get(el) ?? 0),
  })

  function prime() {
    const el = video
    if (priming || !el.paused) return Promise.resolve(false)
    const at = el.currentTime
    const muted = el.muted
    priming = true
    el.muted = true
    return new Promise((resolve) => {
      let settled = false
      const done = (ok) => {
        if (settled) return
        settled = true
        el.removeEventListener('playing', onPlaying)
        clearTimeout(timer)
        expect.pause = now() + QUIET_MS
        if (!el.paused) el.pause()
        el.muted = muted
        if (Math.abs(el.currentTime - at) > 0.01) {
          expect.seekTo = at
          expect.seekUntil = now() + 5000
          el.currentTime = at
        }
        setTimeout(() => { priming = false }, 0)
        resolve(ok)
      }
      const onPlaying = () => done(true)
      el.addEventListener('playing', onPlaying)
      const timer = setTimeout(() => done(el.readyState >= 3), PRIME_LIMIT_MS)
      Promise.resolve(el.play()).catch(() => done(false))
    })
  }

  return {
    kind: 'file',
    preload(item) {
      const url = absolute(item)
      if (next?.url === url || url === src || !swapKeepsPlayPermission()) return
      if (item.kind === 'hls' && !playsHlsNatively(video)) return
      dropNext()
      const el = makeVideo()
      el.className = 'vsync-preload'
      el.setAttribute('aria-hidden', 'true')
      addTracks(el, item)
      el.src = url
      stage.append(el)
      next = { url, video: el }
    },
    load(item, startAt = 0) {
      const url = absolute(item)
      if (url === src) return
      src = url
      hls?.destroy()
      hls = null
      expect.seekTo = startAt
      expect.seekUntil = now() + 5000
      const usable = next?.url === url && next.video.readyState >= 3 && document.fullscreenElement !== video && document.pictureInPictureElement !== video
      if (usable) return swapIn(startAt)
      dropNext()
      addTracks(video, item)
      if (item.kind === 'hls' && !playsHlsNatively(video)) {
        attachHls(url, startAt).catch(error => events.onError?.(error.message))
      } else {
        video.src = url
      }
      if (startAt > 0) video.currentTime = startAt
      return undefined
    },
    ready: () => video.readyState >= 1,
    duration: () => video.duration,
    nextReady: () => next !== null && next.video.currentTime < 0.05 && canStart(media(next.video)),
    canStart: () => !priming && canStart(media(video)),
    loadIdleMs: () => media(video).loadIdleMs,
    prime,
    get priming() { return priming },
    warm() {
      if (video.dataset.played === 'true' || !video.paused || priming) return
      const muted = video.muted
      expect.play = now() + QUIET_MS
      expect.pause = now() + QUIET_MS
      video.muted = true
      Promise.resolve(video.play()).catch(() => {})
      video.pause()
      video.muted = muted
    },
    position: () => video.currentTime,
    paused: () => video.paused,
    buffering: () => !video.paused && video.readyState < 3,
    rate: () => video.playbackRate,
    play() {
      expect.play = now() + QUIET_MS
      return video.play()
    },
    pause() {
      expect.pause = now() + QUIET_MS
      video.pause()
    },
    seek(to) {
      expect.seekTo = to
      expect.seekUntil = now() + 5000
      video.currentTime = to
    },
    setRate(rate) {
      if (Math.abs(video.playbackRate - rate) < 1e-6) return
      expect.rate = rate
      video.playbackRate = rate
    },
    get element() { return video },
    destroy() {
      clearTimeout(seekTimer)
      hls?.destroy()
      dropNext()
      release(video)
    },
  }
}

const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), b => b.toString(16).padStart(2, '0')).join('')

function tabClientId() {
  try {
    const stored = sessionStorage.getItem('media-hub.clientId')
    if (stored) return stored
    const id = randomId()
    sessionStorage.setItem('media-hub.clientId', id)
    return id
  } catch {
    return randomId()
  }
}

export function joinRoom({ base, roomId, name, language = '', trackLabel = label => label, stage, onUpdate, onEvent, onFullScreen }) {
  const clientId = tabClientId()
  const samples = []
  let offset = null
  let ws = null
  let retry = 0
  let retryTimer = null
  let pingTimer = null
  let pingSeq = 0
  let state = null
  let player = null
  let loadedIndex = null
  let lastSeq = null
  let lastMembers = null
  let settleUntil = 0
  let nudging = false
  let needsGesture = false
  let playAttempts = 0
  let stalled = false
  let bufferingSince = null
  let readySent = { gate: null, at: 0 }
  let startTimer = null
  let connection = 'connecting'
  let closed = false
  let lastDrift = null
  let localUntil = 0
  let advancing = false
  let advanceTimer = null
  let nextSent = null
  let held = null

  const serverNow = () => Date.now() + (offset?.offset ?? 0)

  function view() {
    onUpdate({
      connection,
      room: state?.room ?? null,
      members: state?.members ?? [],
      clientId,
      needsGesture,
      drift: lastDrift,
      rtt: offset?.rtt ?? null,
      wait: waitView(),
    })
  }

  function waitView() {
    const gate = state?.room.gate ?? null
    if (gate === null) return null
    const now = serverNow()
    const tap = held?.gate === gate.id && typeof player?.prime === 'function' && offerTap({ loadingMs: Date.now() - held.since })
    return { reason: gate.reason, held: state.room.playing, age: now - gate.since, canSkip: now >= gate.skipAt, tap }
  }

  function send(message) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message))
  }

  function op(message) {
    send({ t: 'op', ...message })
  }

  function ping() {
    send({ t: 'ping', id: ++pingSeq, client: Date.now() })
  }

  function connect() {
    if (closed) return
    const url = new URL(`ws?room=${encodeURIComponent(roomId)}`, base)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    ws = new WebSocket(url)
    ws.addEventListener('open', () => {
      retry = 0
      nextSent = null
      send({ t: 'hello', clientId, name })
      for (let n = 0; n < PING_BURST; n++) setTimeout(ping, n * 150)
      clearInterval(pingTimer)
      pingTimer = setInterval(ping, PING_MS)
    })
    ws.addEventListener('message', (event) => {
      let message
      try {
        message = JSON.parse(event.data)
      } catch {
        return
      }
      if (message.t === 'pong') {
        samples.push({ sent: message.client, received: Date.now(), server: message.server })
        if (samples.length > PING_SAMPLES) samples.shift()
        offset = clockOffset(samples)
      } else if (message.t === 'state') {
        if (offset === null) offset = { offset: message.serverTime - Date.now(), rtt: Infinity }
        receive(message)
      }
    })
    ws.addEventListener('close', (event) => {
      clearInterval(pingTimer)
      if (closed) return
      if (event.code === 4404 || event.code === 4410) {
        connection = 'closed'
        view()
        return
      }
      connection = 'reconnecting'
      view()
      retryTimer = setTimeout(connect, RETRY_MS[Math.min(retry++, RETRY_MS.length - 1)])
    })
  }

  function receive(message) {
    const previous = state
    state = message
    connection = 'live'
    const last = message.room.last
    if (last !== null && lastSeq !== null && last.seq > lastSeq && last.clientId !== clientId) onEvent({ kind: 'action', last, item: message.room.items[last.index] })
    if (last !== null && last.clientId === clientId && last.seq > (lastSeq ?? 0)) localUntil = 0
    if (last !== null) lastSeq = Math.max(lastSeq ?? 0, last.seq)
    else lastSeq ??= 0
    const names = new Map(message.members.filter(m => m.clientId !== clientId).map(m => [m.clientId, m.name]))
    if (lastMembers !== null) {
      for (const [id, who] of names) if (!lastMembers.has(id)) onEvent({ kind: 'joined', name: who })
      for (const [id, who] of lastMembers) if (!names.has(id)) onEvent({ kind: 'left', name: who })
    }
    lastMembers = names
    if (previous?.room.index !== message.room.index) settleUntil = 0
    scheduleAdvance(message.clock.advance)
    reconcile()
    view()
  }

  const local = () => { localUntil = Date.now() + ECHO_WAIT_MS }
  const events = {
    onLocal: local,
    onPlay: (position) => {
      local()
      op({ op: 'play', position })
    },
    onPause: (position) => {
      local()
      op({ op: 'pause', position })
    },
    onSeek: (position) => {
      local()
      settleUntil = Date.now() + SEEK_SETTLE_MS
      op({ op: 'seek', position })
    },
    onRate: (rate) => {
      local()
      op({ op: 'rate', rate })
    },
    onEnded: () => op({ op: 'ended', from: state?.room.index }),
    onDuration: duration => op({ op: 'duration', index: state?.room.index, duration }),
    onError: message => onEvent({ kind: 'error', message }),
  }

  function scheduleAdvance(advance) {
    if (advance === null || advance === undefined) {
      clearTimeout(advanceTimer?.id)
      advanceTimer = null
      return
    }
    if (advanceTimer?.at === advance.at && advanceTimer.to === advance.to) return
    clearTimeout(advanceTimer?.id)
    advanceTimer = {
      at: advance.at,
      to: advance.to,
      id: setTimeout(() => {
        advanceTimer = null
        if (state === null || state.room.index !== advance.to - 1) return
        const duration = state.room.items[advance.to]?.duration ?? null
        advancing = true
        state = { ...state, room: { ...state.room, index: advance.to }, clock: { ...state.clock, playing: true, position: 0, updatedAt: advance.at, duration, advance: null } }
        reconcile()
        view()
      }, Math.max(0, advance.at - serverNow())),
    }
  }

  function scheduleStart(at) {
    if (startTimer?.at === at) return
    clearTimeout(startTimer?.id)
    startTimer = {
      at,
      id: setTimeout(() => {
        startTimer = null
        const current = player
        if (current === null || !current.paused()) return
        settleUntil = Date.now() + START_SETTLE_MS
        Promise.resolve(current.play()).catch(() => {
          needsGesture = true
          view()
        })
      }, Math.max(0, at - serverNow())),
    }
  }

  function cancelStart() {
    clearTimeout(startTimer?.id)
    startTimer = null
  }

  function reportReady(current) {
    const gate = state.room.gate
    if (gate === null) return
    if (state.members.find(member => member.clientId === clientId)?.wait !== 'loading') return
    if (Math.abs(current.position() - state.clock.position) > PAUSED_TOLERANCE_S || !current.canStart()) return
    if (readySent.gate === gate.id && Date.now() - readySent.at < READY_RESEND_MS) return
    readySent = { gate: gate.id, at: Date.now() }
    op({ op: 'ready', gate: gate.id, ...(Number.isFinite(offset?.rtt) ? { rtt: Math.round(offset.rtt) } : {}) })
  }

  const ownWait = () => state.members.find(member => member.clientId === clientId)?.wait ?? null

  function helpLoading(current) {
    const gate = state.room.gate
    if (gate === null || ownWait() !== 'loading') {
      held = null
      return
    }
    if (held?.gate !== gate.id) held = { gate: gate.id, since: Date.now(), primed: false }
    if (typeof current.prime !== 'function') return
    if (!shouldPrime({ heldMs: Date.now() - held.since, ready: current.canStart(), paused: current.paused(), loadIdleMs: current.loadIdleMs(), primed: held.primed })) return
    held.primed = true
    current.prime().then(() => reconcile())
  }

  function ensurePlayer() {
    if (player !== null) return player
    player = createVideoPlayer(stage, events, { base, language, trackLabel, onFullScreen })
    loadedIndex = null
    return player
  }

  function watchBuffering(current) {
    const now = Date.now()
    const buffering = current.buffering()
    bufferingSince = buffering ? (bufferingSince ?? now) : null
    if (!buffering) stalled = false
    if (!buffering || stalled || now - bufferingSince < STALL_GRACE_MS || now < settleUntil) return
    if (!state.clock.playing || serverNow() < state.clock.updatedAt) return
    stalled = true
    op({ op: 'stall', position: current.position() })
  }

  function reconcile() {
    if (state === null) return
    const { room, clock } = state
    const item = room.items[room.index]
    if (item === undefined || item.status !== 'ready') {
      cancelStart()
      if (player !== null && loadedIndex !== room.index) {
        player.destroy()
        player = null
        loadedIndex = null
      }
      return
    }
    const target = expectedPosition(clock, serverNow())
    const current = ensurePlayer()
    if (loadedIndex !== room.index) {
      loadedIndex = room.index
      settleUntil = advancing ? 0 : Date.now() + SEEK_SETTLE_MS
      current.load(item, advancing && target < 0.5 ? 0 : target)
      advancing = false
      nudging = false
    }
    helpLoading(current)
    if (current.priming) return
    if (!current.ready() || Date.now() < localUntil) return
    watchBuffering(current)
    const startsLater = clock.playing && serverNow() < clock.updatedAt
    if (!clock.playing || startsLater) {
      if (!current.paused()) current.pause()
      current.setRate(clock.rate)
      nudging = false
      lastDrift = current.position() - target
      if (Math.abs(lastDrift) > PAUSED_TOLERANCE_S && Date.now() > settleUntil) {
        current.seek(target)
        settleUntil = Date.now() + SEEK_SETTLE_MS
      }
      reportReady(current)
      if (startsLater) scheduleStart(clock.updatedAt)
      else cancelStart()
      return
    }
    if (current.paused()) {
      if (Date.now() < settleUntil) return
      if (playAttempts >= 2 && !needsGesture) {
        needsGesture = true
        view()
      }
      playAttempts += 1
      if (Math.abs(current.position() - target) > PAUSED_TOLERANCE_S) current.seek(target)
      settleUntil = Date.now() + SEEK_SETTLE_MS
      Promise.resolve(current.play()).catch(() => {
        if (!needsGesture) {
          needsGesture = true
          view()
        }
      })
      return
    }
    playAttempts = 0
    if (needsGesture) {
      needsGesture = false
      view()
    }
    if (current.buffering() || Date.now() < settleUntil) return
    const fix = correction({ local: current.position(), expected: target, rate: clock.rate, nudging })
    lastDrift = fix.drift
    if (fix.action === 'seek') {
      current.seek(fix.to)
      current.setRate(clock.rate)
      nudging = false
      settleUntil = Date.now() + SEEK_SETTLE_MS
    } else if (fix.action === 'rate') {
      current.setRate(fix.rate)
      nudging = true
    } else {
      current.setRate(clock.rate)
      nudging = false
    }
  }

  function preloadNext() {
    if (player === null || state === null) return
    const next = state.room.items[state.room.index + 1]
    if (next === undefined || next.status !== 'ready' || loadedIndex !== state.room.index) return
    if (preloadDue({ duration: player.duration(), position: player.position() })) player.preload(next)
    if (nextSent !== state.room.index && player.nextReady?.()) {
      nextSent = state.room.index
      op({ op: 'nextready', from: state.room.index })
    }
  }

  const firstTap = () => {
    if (player === null || typeof player.warm !== 'function') return
    player.warm()
    for (const type of TAP_EVENTS) document.removeEventListener(type, firstTap, true)
  }
  for (const type of TAP_EVENTS) document.addEventListener(type, firstTap, true)

  const tick = setInterval(() => {
    reconcile()
    preloadNext()
    view()
  }, TICK_MS)
  connect()
  view()

  return {
    clientId,
    get media() { return player?.element ?? null },
    select(index) {
      op({ op: 'select', index })
    },
    skip() {
      const gate = state?.room.gate
      if (gate) op({ op: 'skip', gate: gate.id })
    },
    continueLoading() {
      if (typeof player?.prime !== 'function') return
      if (held !== null) held.primed = true
      player.prime().then(() => reconcile())
      view()
    },
    unlock() {
      needsGesture = false
      playAttempts = 0
      if (player !== null) Promise.resolve(player.play()).catch(() => { needsGesture = true; view() })
      view()
    },
    destroy() {
      closed = true
      for (const type of TAP_EVENTS) document.removeEventListener(type, firstTap, true)
      cancelStart()
      clearTimeout(advanceTimer?.id)
      clearInterval(tick)
      clearInterval(pingTimer)
      clearTimeout(retryTimer)
      ws?.close(1000, 'left')
      player?.destroy()
      player = null
    },
  }
}
