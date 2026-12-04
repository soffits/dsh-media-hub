export function windowOf(focus, total, { ahead, behind }) {
  return { first: Math.max(1, focus - behind), last: Math.min(total, focus + ahead) }
}

export function planCache({ total, focuses, cached, finished, skip = new Set(), pinned = false, ahead, behind }) {
  const protect = new Set()
  const want = []
  const add = (n) => {
    if (!cached.has(n) && !want.includes(n) && (!skip.has(n) || focuses.includes(n))) want.push(n)
  }
  for (const focus of focuses) {
    const { first, last } = windowOf(focus, total, { ahead, behind })
    for (let n = first; n <= last; n++) protect.add(n)
    for (let n = focus; n <= last; n++) add(n)
  }
  if (pinned) {
    const start = focuses[0] ?? 1
    for (let n = start; n <= total; n++) add(n)
    for (let n = 1; n < start; n++) add(n)
  }
  const trim = pinned ? [] : [...cached].filter(n => finished.has(n) && !protect.has(n)).sort((a, b) => a - b)
  return { want, protect, trim }
}

export function pickEvictions(entries, capBytes) {
  if (!(capBytes > 0)) return []
  let used = entries.reduce((sum, entry) => sum + entry.bytes, 0)
  const out = []
  for (const entry of entries.filter(e => !e.protected).sort((a, b) => a.lastAt - b.lastAt)) {
    if (used <= capBytes) break
    out.push(entry.key)
    used -= entry.bytes
  }
  return out
}

export function nextRun(want, have) {
  const missing = want.filter(n => !have.has(n))
  if (missing.length === 0) return null
  const from = missing[0]
  let to = from
  while (missing.includes(to + 1)) to += 1
  return [from, to]
}
