import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: dom.window.localStorage })
const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(async () => {
  await server.close()
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})
const {
  addWorkingDays,
  bringBackIdea,
  coolIdea,
  getRestingIdeas,
  getSnoozeWorkingDays,
  isSnoozed,
  loadSprintSnoozes,
  saveSprintSnoozes,
  snoozeIdea,
  sprintSnoozeStorageKey,
} = await server.ssrLoadModule('/src/features/standup/utils/sprintRecoverySnooze.ts')
const { formatDateKey } = await server.ssrLoadModule('/src/features/standup/utils/dateOnly.ts')

beforeEach(() => localStorage.clear())

const day = (month: number, date: number) => new Date(2026, month - 1, date)
const FINISH = '2026-10-30'
// Wed Oct 21, 2026.
const WEDNESDAY = day(10, 21)

test('working days skip the weekend', () => {
  assert.equal(formatDateKey(addWorkingDays(WEDNESDAY, 2)), '2026-10-23')
  assert.equal(formatDateKey(addWorkingDays(day(10, 23), 2)), '2026-10-27')
  assert.equal(formatDateKey(addWorkingDays(day(10, 24), 1)), '2026-10-26', 'from a Saturday, the next working day is Monday')
})

test('a first snooze rests an idea for two working days, and it returns on the day after', () => {
  const snoozes = snoozeIdea({}, 'assign:1', WEDNESDAY, FINISH)

  assert.deepEqual(snoozes['assign:1'], { until: '2026-10-23', count: 1 })
  assert.equal(isSnoozed(snoozes, 'assign:1', WEDNESDAY), true)
  assert.equal(isSnoozed(snoozes, 'assign:1', day(10, 22)), true)
  assert.equal(isSnoozed(snoozes, 'assign:1', day(10, 23)), false)
  assert.equal(isSnoozed(snoozes, 'assign:2', WEDNESDAY), false)
})

test('an idea snoozed before rests four working days, even after the earlier snooze expired or was brought back', () => {
  const first = snoozeIdea({}, 'finish:7', WEDNESDAY, FINISH)
  assert.equal(getSnoozeWorkingDays(first, 'finish:7'), 4)

  const later = snoozeIdea(first, 'finish:7', day(10, 26), FINISH)
  assert.deepEqual(later['finish:7'], { until: '2026-10-30', count: 2 })

  const broughtBack = bringBackIdea(first, 'finish:7', WEDNESDAY)
  assert.equal(isSnoozed(broughtBack, 'finish:7', WEDNESDAY), false)
  assert.equal(snoozeIdea(broughtBack, 'finish:7', WEDNESDAY, FINISH)['finish:7'].until, '2026-10-27')
})

test('a snooze never reaches past the day after the sprint ends', () => {
  const snoozes = snoozeIdea({}, 'trim:3', day(10, 30), FINISH)

  assert.equal(snoozes['trim:3'].until, '2026-10-31')
})

test('a mention rests the idea for two working days with a note, and does not make the next snooze longer', () => {
  const cooled = coolIdea({}, 'finish:9', WEDNESDAY, 'Mentioned Alex', FINISH)

  assert.deepEqual(cooled['finish:9'], { until: '2026-10-23', count: 0, note: 'Mentioned Alex' })
  assert.equal(getSnoozeWorkingDays(cooled, 'finish:9'), 2)
})

test('resting ideas are listed soonest first, and ended ones are left out', () => {
  let snoozes = snoozeIdea({}, 'b', WEDNESDAY, FINISH)
  snoozes = snoozeIdea(snoozes, 'a', day(10, 22), FINISH)
  snoozes = snoozeIdea(snoozes, 'c', day(10, 19), FINISH)

  assert.deepEqual(getRestingIdeas(snoozes, WEDNESDAY).map(({ key }: { key: string }) => key), ['b', 'a'])
})

test('snoozes are remembered per team and sprint, and bad saved data is ignored', () => {
  const snoozes = snoozeIdea({}, 'assign:1', WEDNESDAY, FINISH)
  saveSprintSnoozes('team-a', 'Sprint 18', snoozes)

  assert.deepEqual(loadSprintSnoozes('team-a', 'Sprint 18'), snoozes)
  assert.deepEqual(loadSprintSnoozes('team-a', 'Sprint 19'), {})
  assert.deepEqual(loadSprintSnoozes('team-b', 'Sprint 18'), {})

  localStorage.setItem(sprintSnoozeStorageKey('team-a', 'Sprint 18'), JSON.stringify({
    good: { until: '2026-10-23', count: 1, note: 'Mentioned Alex' },
    badDate: { until: 'soon', count: 1 },
    badCount: { until: '2026-10-23', count: -1 },
    notAnObject: 5,
  }))
  assert.deepEqual(loadSprintSnoozes('team-a', 'Sprint 18'), { good: { until: '2026-10-23', count: 1, note: 'Mentioned Alex' } })

  localStorage.setItem(sprintSnoozeStorageKey('team-a', 'Sprint 18'), '{not json')
  assert.deepEqual(loadSprintSnoozes('team-a', 'Sprint 18'), {})
})
