export function playsHlsNatively(video, {
  webkit = typeof HTMLVideoElement !== 'undefined' && 'webkitSupportsPresentationMode' in HTMLVideoElement.prototype,
  mse = typeof MediaSource !== 'undefined' || typeof ManagedMediaSource !== 'undefined',
} = {}) {
  if (video.canPlayType('application/vnd.apple.mpegurl') === '') return false
  return webkit || !mse
}
