import { Icon, React, h } from './ui.js'
import { Picture } from './details.js'

export function LibraryCover({ pictures, icon }) {
  return h(Picture, { pictures, className: 'vsync-poster vsync-libCover', emptyClassName: 'vsync-poster vsync-libCover vsync-posterEmpty', icon })
}

export function LibraryCard({ cover, title, badge, lead, rest = [], tags = [], aside = null, actions, expand = null, below = null }) {
  return h('li', { className: 'vsync-show' },
    h('div', { className: 'vsync-row' },
      cover,
      h('span', { className: 'vsync-rowText' },
        h('span', { className: 'vsync-cardHead' }, title, h('span', { className: 'vsync-badge' }, badge),
          expand && h('button', { type: 'button', className: 'vsync-expand', 'aria-expanded': String(expand.open), 'aria-label': expand.label, title: expand.label, onClick: expand.onToggle }, h(Icon.Chevron, { open: expand.open }))),
        h('span', { className: 'vsync-rowMeta vsync-rowLead' }, lead.map((part, n) => h('span', { key: n }, part))),
        rest.length > 0 && h('span', { className: 'vsync-rowMeta vsync-rowMuted' }, rest.map((part, n) => h('span', { key: n }, part))),
        tags.length > 0 && h('span', { className: 'vsync-tags' }, tags.map(tag => h('span', { key: tag, className: 'vsync-tag' }, tag))),
        aside),
      actions),
    below)
}
