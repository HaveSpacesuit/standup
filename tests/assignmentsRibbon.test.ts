import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
  ssr: { noExternal: [/^@stratakit\//] },
})
after(() => server.close())
const { Root } = await server.ssrLoadModule('@stratakit/mui')
const { AssignmentsSprintRibbon } = await server.ssrLoadModule('/src/features/standup/components/AssignmentsSprintRibbon.tsx')
type RibbonProps = ComponentProps<typeof import('../src/features/standup/components/AssignmentsSprintRibbon.tsx').AssignmentsSprintRibbon>

const segments = { total: 0, done: 0, review: 0, withQa: 0, open: 0 }
const changes = { count: 3, since: 'yesterday 5:12 PM', changedOnly: false, onToggleChangedOnly: () => {}, onMarkAllSeen: () => {} }
const render = (props: Partial<RibbonProps> = {}) =>
  renderToStaticMarkup(createElement(Root, null, createElement(AssignmentsSprintRibbon, { iteration: null, sprintName: 'Sprint 12', segments, ...props })))
const text = (html: string) => html.replace(/<style[^>]*>[^<]*<\/style>/g, '').replace(/<[^>]+>/g, '')

test('the ribbon counts the changes since the viewer last looked and offers to narrow to them or clear them', () => {
  const html = render({ changes })
  assert.match(html, /aria-label="Your sprint and what changed"/)
  assert.match(html, /role="status">(?:<style[^>]*>[^<]*<\/style>|<span[^>]*><\/span>)*<span[^>]*>3 changes<\/span> since yesterday 5:12 PM</)
  assert.match(html, /aria-pressed="false"[^>]*>Show only changed</)
  assert.match(html, />Mark all seen</)

  const narrowed = render({ changes: { ...changes, changedOnly: true } })
  assert.match(narrowed, /aria-pressed="true"[^>]*>Show only changed</)
  assert.match(text(render({ changes: { ...changes, count: 1 } })), /1 change since/)
})

test('with nothing changed the ribbon says so and offers no actions, and without changes it is the sprint alone', () => {
  const none = render({ changes: { ...changes, count: 0 } })
  assert.match(text(none), /No changes since yesterday 5:12 PM/)
  assert.doesNotMatch(none, /Show only changed|Mark all seen/)

  const sprintOnly = render()
  assert.match(sprintOnly, /aria-label="Your sprint"/)
  assert.doesNotMatch(text(sprintOnly), /since/)
})

test('the changes show even when no sprint is named, and a ribbon with neither renders nothing', () => {
  const html = render({ sprintName: null, changes })
  assert.match(text(html), /3 changes since yesterday/)
  assert.doesNotMatch(text(html), /Your effort/)
  assert.doesNotMatch(render({ sprintName: null }), /<section/)
})
