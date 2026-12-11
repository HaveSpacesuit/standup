import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'

const storage = new Map<string, string>()
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => void storage.set(key, value),
  },
})

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
let visibility: 'visible' | 'hidden' = 'visible'
Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => visibility })
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
})
const { createRoot } = await import('react-dom/client')
const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(async () => {
  await server.close()
  dom.window.close()
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})
const {
  ASSIGNMENT_VISIT_GAP_MS,
  FIRST_VISIT_LOOKBACK_MS,
  formatSince,
  getAssignmentChanges,
  parseAssignmentVisit,
  serializeAssignmentVisit,
  startAssignmentVisit,
} = await server.ssrLoadModule('/src/features/standup/utils/assignmentChanges.ts')
const { assignmentsVisitStorageKey } = await server.ssrLoadModule('/src/features/standup/utils/lastViews.ts')
const { useAssignmentVisit } = await server.ssrLoadModule('/src/features/standup/hooks/useAssignmentVisit.ts')

const HOUR_MS = 60 * 60 * 1000
const NOW = Date.parse('2026-05-20T15:00:00.000Z')
const iso = (offsetMs: number, from = NOW) => new Date(from + offsetMs).toISOString()

beforeEach(() => {
  storage.clear()
  visibility = 'visible'
})

test('a first visit looks back a day; later visits keep the baseline until hours away', () => {
  assert.deepEqual(startAssignmentVisit(null, NOW), { baselineAt: iso(-FIRST_VISIT_LOOKBACK_MS), lastActiveAt: iso(0) })

  const stored = { baselineAt: iso(-30 * HOUR_MS), lastActiveAt: iso(-ASSIGNMENT_VISIT_GAP_MS + 1) }
  assert.deepEqual(startAssignmentVisit(stored, NOW), { baselineAt: stored.baselineAt, lastActiveAt: iso(0) }, 'just under the gap is the same visit')

  const away = { baselineAt: iso(-30 * HOUR_MS), lastActiveAt: iso(-ASSIGNMENT_VISIT_GAP_MS) }
  assert.deepEqual(startAssignmentVisit(away, NOW), { baselineAt: away.lastActiveAt, lastActiveAt: iso(0) }, 'the gap starts a new visit from when the viewer was last here')

  const skewed = { baselineAt: iso(-30 * HOUR_MS), lastActiveAt: iso(HOUR_MS) }
  assert.equal(startAssignmentVisit(skewed, NOW).baselineAt, skewed.baselineAt, 'a last-active time in the future is not time away')
})

test('a saved visit round-trips, and anything else reads as no visit', () => {
  const visit = { baselineAt: iso(-HOUR_MS), lastActiveAt: iso(0) }
  assert.deepEqual(parseAssignmentVisit(serializeAssignmentVisit(visit)), visit)

  for (const raw of [null, '', 'not json', 'null', '[]', '{}', JSON.stringify({ baselineAt: iso(0) }), JSON.stringify({ baselineAt: 'x', lastActiveAt: iso(0) })]) {
    assert.equal(parseAssignmentVisit(raw), null, String(raw))
  }
})

test('changes are the latest tracked changes after the baseline that the viewer did not make', () => {
  const viewer = { keys: new Set(['ada@example.com', 'ada lovelace']), rowLabel: null }
  const baselineAt = iso(-6 * HOUR_MS)
  const rows = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((id) => ({ item: { id } }))
  const detail = (changedAt: string | undefined, extra: Record<string, unknown> = {}) => ({ reason: 'Moved to Done', changedAt, idleDays: 0, agingLevel: 0, ...extra })
  const details = {
    1: detail(iso(-2 * HOUR_MS), { changedBy: 'qa@example.com' }),
    2: detail(iso(-2 * HOUR_MS), { changedBy: 'Ada@Example.com' }),
    3: detail(iso(-2 * HOUR_MS), { changedBy: 'Ada Lovelace' }),
    4: detail(iso(-7 * HOUR_MS), { changedBy: 'qa@example.com' }),
    5: detail(baselineAt, { changedBy: 'qa@example.com' }),
    6: detail(iso(-HOUR_MS)),
    7: { idleDays: 3, agingLevel: 1 },
    8: detail(undefined, { changedBy: 'qa@example.com' }),
  }

  const changes = getAssignmentChanges(rows, details, viewer, baselineAt)
  assert.deepEqual([...changes.keys()], [1, 6], 'a teammate’s change counts, and so does one with no named author')
  assert.deepEqual(changes.get(1), { reason: 'Moved to Done', changedAt: iso(-2 * HOUR_MS) })
  assert.equal(getAssignmentChanges(rows, details, viewer, 'not a date').size, 0)
})

test('the baseline reads as today, yesterday, a weekday, or a date', () => {
  const now = new Date(2026, 4, 20, 15, 0).getTime()
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 4, day, hour, minute).toISOString()
  const time = (day: number, hour: number, minute = 0) => new Date(2026, 4, day, hour, minute).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

  assert.equal(formatSince(at(20, 9, 5), now), `today ${time(20, 9, 5)}`)
  assert.equal(formatSince(at(19, 23, 59), now), `yesterday ${time(19, 23, 59)}`)
  assert.equal(formatSince(at(17, 8), now), `${new Date(2026, 4, 17).toLocaleDateString([], { weekday: 'long' })} ${time(17, 8)}`)
  assert.equal(formatSince(at(1, 8), now), `${new Date(2026, 4, 1).toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time(1, 8)}`)
  assert.equal(formatSince('not a date', now), '')
})

async function mountVisit(teamId: string) {
  const seen: { current: { baselineAt: string; markAllSeen: () => void } | null } = { current: null }
  function Harness({ team }: { team: string }) {
    seen.current = useAssignmentVisit(team)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(createElement(Harness, { team: teamId })))
  return {
    seen,
    setTeam: (team: string) => act(async () => root.render(createElement(Harness, { team }))),
    unmount: () => act(() => root.unmount()),
  }
}

const stored = (teamId: string) => parseAssignmentVisit(storage.get(assignmentsVisitStorageKey(teamId)) ?? null)
const save = (teamId: string, visit: { baselineAt: string; lastActiveAt: string }) => storage.set(assignmentsVisitStorageKey(teamId), serializeAssignmentVisit(visit))

test('the visit is saved per team, and hours away move the baseline up to when the viewer was last there', async () => {
  const before = Date.now()
  const first = await mountVisit('team-a')
  assert.ok(Date.parse(first.seen.current!.baselineAt) <= before - FIRST_VISIT_LOOKBACK_MS + 1000, 'a first visit looks back a day')
  assert.ok(stored('team-a'), 'the visit is saved')
  assert.equal(stored('team-b'), null, 'another team has its own')
  await first.unmount()

  const lastHere = iso(-5 * HOUR_MS, Date.now())
  save('team-a', { baselineAt: iso(-30 * HOUR_MS, Date.now()), lastActiveAt: lastHere })
  const second = await mountVisit('team-a')
  assert.equal(second.seen.current!.baselineAt, lastHere)
  await second.unmount()
})

test('a visit holds across a quick return, moves to now on mark all seen, and follows the team', async () => {
  const baselineAt = iso(-30 * HOUR_MS, Date.now())
  save('team-a', { baselineAt, lastActiveAt: iso(-HOUR_MS, Date.now()) })
  const visit = await mountVisit('team-a')
  assert.equal(visit.seen.current!.baselineAt, baselineAt, 'within the gap it is the same visit')

  const beforeMark = Date.now()
  await act(async () => visit.seen.current!.markAllSeen())
  assert.ok(Date.parse(visit.seen.current!.baselineAt) >= beforeMark)
  assert.equal(stored('team-a')?.baselineAt, visit.seen.current!.baselineAt, 'marking seen is saved')

  await visit.setTeam('team-b')
  assert.ok(Date.parse(visit.seen.current!.baselineAt) < beforeMark, 'another team starts from its own baseline, not team-a’s')
  await visit.unmount()
})

test('leaving the page, or hiding the tab, records when the viewer was last active', async () => {
  const visit = await mountVisit('team-a')
  const baselineAt = visit.seen.current!.baselineAt
  const longAgo = iso(-HOUR_MS, Date.now())

  save('team-a', { baselineAt, lastActiveAt: longAgo })
  visibility = 'hidden'
  await act(async () => document.dispatchEvent(new dom.window.Event('visibilitychange')))
  assert.ok(Date.parse(stored('team-a')!.lastActiveAt) > Date.parse(longAgo), 'hiding the tab')

  save('team-a', { baselineAt, lastActiveAt: longAgo })
  await visit.unmount()
  assert.ok(Date.parse(stored('team-a')!.lastActiveAt) > Date.parse(longAgo), 'unmounting')
})

test('a tab left open past the gap starts a new visit when it is shown again', async () => {
  const visit = await mountVisit('team-a')
  const firstBaseline = visit.seen.current!.baselineAt

  const lastHere = iso(-5 * HOUR_MS, Date.now())
  save('team-a', { baselineAt: firstBaseline, lastActiveAt: lastHere })
  await act(async () => document.dispatchEvent(new dom.window.Event('visibilitychange')))
  assert.equal(visit.seen.current!.baselineAt, lastHere)
  await visit.unmount()
})
