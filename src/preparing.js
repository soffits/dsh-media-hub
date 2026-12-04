export function needs(rooms, ahead, keyOf) {
  const out = new Map()
  for (const room of rooms) {
    for (let distance = 0; distance <= ahead; distance++) {
      const item = room.items[room.index + distance]
      if (item === undefined) break
      const key = keyOf(room, item)
      if (key !== null && !(out.get(key) <= distance)) out.set(key, distance)
    }
  }
  return out
}

export function planPreparing(need, waiting, running) {
  const busy = new Set(running)
  const idle = [...waiting].filter(key => !busy.has(key) && need.has(key))
  const stop = [...busy].filter(key => !need.has(key))
  const start = idle.filter(key => need.get(key) === 0)
  if (![...busy].some(key => need.get(key) > 0)) {
    const next = idle.filter(key => need.get(key) > 0).sort((a, b) => need.get(a) - need.get(b))[0]
    if (next !== undefined) start.push(next)
  }
  return { start, stop }
}
