import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'
import type { InboxSectionStatus } from '../src/features/standup/utils/inboxClearSections.ts'
import type { InboxSourceId } from '../src/features/standup/utils/inboxPreferences.ts'

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
  ssr: { noExternal: [/^@stratakit\//] },
})
after(() => server.close())

const { canFoldInboxSections, trackClearSections } = await server.ssrLoadModule('/src/features/standup/utils/inboxClearSections.ts')
const { Root } = await server.ssrLoadModule('@stratakit/mui')
const { createInboxSectionBuilder } = await server.ssrLoadModule('/src/features/standup/components/inboxSectionBuilder.tsx')
const { INBOX_SOURCE_META } = await server.ssrLoadModule('/src/features/standup/components/inboxDisplay.ts')

const none: ReadonlySet<InboxSourceId> = new Set()
const status = (id: InboxSourceId, overrides: Partial<InboxSectionStatus> = {}): InboxSectionStatus => ({
  id,
  count: 0,
  hiddenCount: 0,
  loading: false,
  error: null,
  ...overrides,
})
const ids = (set: ReadonlySet<InboxSourceId>) => [...set].sort()

test('a section with nothing waiting, failing or put away is clear, and one with something to say is not', () => {
  const clear = trackClearSections(none, [
    status('my-prs'),
    status('to-review', { count: 2 }),
    status('sprint', { error: 'The forecast could not be read.' }),
    status('triage', { hiddenCount: 1 }),
    status('queries'),
  ])
  assert.deepEqual(ids(clear), ['my-prs', 'queries'])
})

test('a section on its first read is not clear until the read ends', () => {
  const loading = trackClearSections(none, [status('pipelines', { loading: true }), status('tests')])
  assert.deepEqual(ids(loading), ['tests'])

  const done = trackClearSections(loading, [status('pipelines'), status('tests')])
  assert.deepEqual(ids(done), ['pipelines', 'tests'])
})

test('a clear section stays clear while it reads again, so a refresh does not open a team that has nothing to do', () => {
  const clear = trackClearSections(none, [status('to-review'), status('queries')])
  const refreshing = trackClearSections(clear, [status('to-review', { loading: true }), status('queries', { loading: true })])
  assert.equal(refreshing, clear)
})

test('a clear section that reads again stops being clear as soon as it finds something or fails', () => {
  const clear = trackClearSections(none, [status('to-review'), status('queries'), status('triage')])

  const found = trackClearSections(clear, [status('to-review', { loading: true, count: 1 }), status('queries'), status('triage')])
  assert.deepEqual(ids(found), ['queries', 'triage'])

  const failed = trackClearSections(found, [status('to-review'), status('queries', { error: 'A pinned query could not be loaded.' }), status('triage')])
  assert.deepEqual(ids(failed), ['to-review', 'triage'])
})

test('a section that left the group starts over if it comes back while reading', () => {
  const clear = trackClearSections(none, [status('pipelines'), status('tests')])
  const removed = trackClearSections(clear, [status('tests')])
  assert.deepEqual(ids(removed), ['tests'])

  const returned = trackClearSections(removed, [status('pipelines', { loading: true }), status('tests')])
  assert.deepEqual(ids(returned), ['tests'])
})

test('the same set comes back when nothing changed, so it can be kept in state without another render', () => {
  const sections = [status('my-prs'), status('to-review', { count: 3 })]
  const clear = trackClearSections(none, sections)
  assert.equal(trackClearSections(clear, sections), clear)
  assert.equal(trackClearSections(none, [status('to-review', { count: 3 })]), none)
})

test('a not-set-up section can fold away only when it has no error', () => {
  const sections = [
    { id: 'to-review' as const, error: null, notSetUp: false },
    { id: 'triage' as const, error: null, notSetUp: true },
  ]
  const clear = new Set<InboxSourceId>(['to-review'])
  assert.equal(canFoldInboxSections(sections, clear), true)
  assert.equal(canFoldInboxSections([
    sections[0],
    { id: 'triage', error: 'Triage settings could not be read.', notSetUp: true },
  ], clear), false)
})

const section = createInboxSectionBuilder({ hidden: {}, filter: '', now: Date.now(), limit: 5, headingLevel: 'h3', onRestoreHidden: () => {} })
const renderEntry = (entry: { key: string; value: string }) => createElement('li', { key: entry.key }, entry.value)
const entries = (...values: string[]) => values.map((value, index) => ({ key: `e${index}`, signature: String(index), searchText: value, value }))

test('a snoozed sprint action leaves a neutral empty state and can still be brought back', () => {
  const [entry] = entries('Review the sprint forecast')
  const now = 1000
  const buildSection = createInboxSectionBuilder({
    hidden: { [entry.key]: { signature: entry.signature, savedAt: now, until: now + 1000 } },
    filter: '', now, limit: 5, headingLevel: 'h3', onRestoreHidden: () => {},
  })
  const model = buildSection('sprint', [entry], { loading: false, error: null, renderEntry })
  const dom = new JSDOM(renderToStaticMarkup(createElement(Root, null, model.render(false))))
  try {
    const card = dom.window.document.querySelector('[data-inbox-source="sprint"]')!
    assert.equal(card.querySelector('h3')?.textContent, 'Sprint actions')
    assert.equal(card.querySelector('[role="status"]')?.textContent, 'No sprint actions to show.')
    assert.match(card.textContent!, /Bring back 1 put away/)
  } finally {
    dom.window.close()
  }
})

/** Builds the section as its group would, with what the group has tracked so far, and renders it. */
function renderSection(previous: ReadonlySet<InboxSourceId>, model: { id: InboxSourceId; render: (clear: boolean) => unknown }) {
  const clear: ReadonlySet<InboxSourceId> = trackClearSections(previous, [model])
  const html = renderToStaticMarkup(createElement(Root, null, model.render(clear.has(model.id))))
  const dom = new JSDOM(html)
  const card = dom.window.document.querySelector(`section[data-inbox-source="${model.id}"]`)!
  const result = {
    clear,
    placeholder: card.querySelector('[aria-busy="true"]') !== null,
    updating: card.querySelector(`[aria-label="Updating ${INBOX_SOURCE_META[model.id].label}"]`) !== null,
    allClear: card.textContent?.includes(INBOX_SOURCE_META[model.id].allClear) ?? false,
    count: card.querySelector('[aria-label$=" items"], [aria-label$=" item"]')?.textContent ?? null,
  }
  dom.window.close()
  return result
}

test('a refresh keeps an empty card saying it is clear, with a spinner, rather than showing a first read again', () => {
  const options = { error: null, renderEntry }

  const first = renderSection(none, section('queries', [], { ...options, loading: true }))
  assert.deepEqual([first.placeholder, first.allClear, first.updating], [true, false, false], 'the first read shows its placeholder')

  const settled = renderSection(first.clear, section('queries', [], { ...options, loading: false }))
  assert.deepEqual([settled.placeholder, settled.allClear, settled.updating, settled.count], [false, true, false, '0'])

  const refreshing = renderSection(settled.clear, section('queries', [], { ...options, loading: true }))
  assert.deepEqual([refreshing.placeholder, refreshing.allClear, refreshing.updating, refreshing.count], [false, true, true, '0'])

  const found = renderSection(refreshing.clear, section('queries', entries('Bug 5120'), { ...options, loading: true }))
  assert.deepEqual([found.placeholder, found.allClear, found.updating, found.count], [false, false, true, '1'])
})

test('a card that listed items still shows its placeholder when a read empties it, rather than claiming it is clear', () => {
  const options = { error: null, renderEntry }
  const listed = renderSection(none, section('triage', entries('Bug 5120', 'Bug 5121'), { ...options, loading: false }))
  assert.equal(listed.count, '2')

  const reloading = renderSection(listed.clear, section('triage', [], { ...options, loading: true }))
  assert.deepEqual([reloading.placeholder, reloading.allClear], [true, false])
})
