import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { InboxSectionStatus } from '../src/features/standup/utils/inboxQuietSections.ts'
import type { InboxSourceId } from '../src/features/standup/utils/inboxPreferences.ts'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { trackQuietSections } = await server.ssrLoadModule('/src/features/standup/utils/inboxQuietSections.ts')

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

test('a section with nothing waiting, failing or put away is quiet, and one with something to say is not', () => {
  const quiet = trackQuietSections(none, [
    status('my-prs'),
    status('to-review', { count: 2 }),
    status('sprint', { error: 'The forecast could not be read.' }),
    status('triage', { hiddenCount: 1 }),
    status('queries'),
  ])
  assert.deepEqual(ids(quiet), ['my-prs', 'queries'])
})

test('a section on its first read stays a card until the read ends', () => {
  const loading = trackQuietSections(none, [status('pipelines', { loading: true }), status('tests')])
  assert.deepEqual(ids(loading), ['tests'], 'the placeholder is not folded away before anything has been seen')

  const done = trackQuietSections(loading, [status('pipelines'), status('tests')])
  assert.deepEqual(ids(done), ['pipelines', 'tests'])
})

test('a quiet section stays quiet while it reads again, so a refresh does not open it into a card and close it again', () => {
  const quiet = trackQuietSections(none, [status('to-review'), status('queries')])
  const refreshing = trackQuietSections(quiet, [status('to-review', { loading: true }), status('queries', { loading: true })])
  assert.equal(refreshing, quiet)
})

test('a quiet section that reads again becomes a card as soon as it finds something or fails', () => {
  const quiet = trackQuietSections(none, [status('to-review'), status('queries'), status('triage')])

  const found = trackQuietSections(quiet, [status('to-review', { loading: true, count: 1 }), status('queries'), status('triage')])
  assert.deepEqual(ids(found), ['queries', 'triage'])

  const failed = trackQuietSections(found, [status('to-review'), status('queries', { error: 'A pinned query could not be loaded.' }), status('triage')])
  assert.deepEqual(ids(failed), ['to-review', 'triage'])
})

test('a section that left the group starts over, as a card, if it comes back while reading', () => {
  const quiet = trackQuietSections(none, [status('pipelines'), status('tests')])
  const removed = trackQuietSections(quiet, [status('tests')])
  assert.deepEqual(ids(removed), ['tests'])

  const returned = trackQuietSections(removed, [status('pipelines', { loading: true }), status('tests')])
  assert.deepEqual(ids(returned), ['tests'])
})

test('the same set comes back when nothing changed, so it can be kept in state without another render', () => {
  const sections = [status('my-prs'), status('to-review', { count: 3 })]
  const quiet = trackQuietSections(none, sections)
  assert.equal(trackQuietSections(quiet, sections), quiet)
  assert.equal(trackQuietSections(none, [status('to-review', { count: 3 })]), none)
})
