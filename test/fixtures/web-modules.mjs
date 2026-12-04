import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { MODULES } from '../../src/web-files.js'

const web = new URL('../../web/', import.meta.url).href

registerHooks({
  resolve(specifier, context, next) {
    const served = specifier.startsWith('./') && context.parentURL?.startsWith(web) ? MODULES[specifier.slice(2)] : undefined
    return next(served === undefined ? specifier : pathToFileURL(served).href, context)
  },
})
