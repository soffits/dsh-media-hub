import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readLocales } from '@soffits/dsh-plugin-sdk/host'

export const LOCALE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../locale')

export const readWords = (dir, logger) => readLocales(dir, { warn: message => logger?.warn(message) })
