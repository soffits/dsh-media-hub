export const CONTROLS_HEIGHT = 56
export const DOUBLE_CLICK_MS = 250

export function pictureClick({ pointerType, y, height, toggledByBrowser }) {
  if (pointerType !== 'mouse' || toggledByBrowser) return 'none'
  return y < height - CONTROLS_HEIGHT ? 'toggle' : 'none'
}
