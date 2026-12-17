import assert from 'node:assert/strict'
import { after, beforeEach, test } from 'node:test'
import { createServer } from 'vite'

const storage = new Map<string, string>()
let storageThrows = false
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => {
      if (storageThrows) throw new Error('storage unavailable')
      return storage.get(key) ?? null
    },
    setItem: (key: string, value: string) => {
      if (storageThrows) throw new Error('quota exceeded')
      storage.set(key, value)
    },
  },
})

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(async () => {
  await server.close()
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})
const {
  DEFAULT_INBOX_PREFERENCES,
  INBOX_HIDDEN_STORAGE_KEY,
  INBOX_PREFERENCES_STORAGE_KEY,
  canMoveInboxSource,
  getIncludedTeamIds,
  getSharedInboxSources,
  getTeamInboxSources,
  hideInboxItem,
  inboxNeedsBoard,
  isInboxItemHidden,
  isTeamSourceOn,
  loadInboxHidden,
  loadInboxPreferences,
  moveInboxSource,
  pruneInboxHidden,
  restoreInboxItem,
  saveInboxHidden,
  saveInboxPreferences,
  setInboxIncludedTeams,
  setInboxSourceEnabled,
  setInboxTeamCollapsed,
  setInboxTeamSourceEnabled,
  setInboxTestAlert,
  snoozeUntil,
  turnOnInboxSource,
} = await server.ssrLoadModule('/src/features/standup/utils/inboxPreferences.ts')

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date(2026, 4, 20, 22, 30).getTime()
const TEAMS = ['alpha', 'beta', 'gamma']
const sourcesOf = (preferences: unknown, teamId = 'alpha') => getTeamInboxSources(preferences, teamId)

beforeEach(() => {
  storage.clear()
  storageThrows = false
})

test('only My pull requests and To review are on until the user turns on more', () => {
  assert.deepEqual(sourcesOf(DEFAULT_INBOX_PREFERENCES), ['my-prs', 'to-review'])
  assert.deepEqual(sourcesOf(loadInboxPreferences()), ['my-prs', 'to-review'])
  assert.deepEqual(getSharedInboxSources(DEFAULT_INBOX_PREFERENCES), [], 'Pipelines and Test alerts are offered but off')
  assert.equal(DEFAULT_INBOX_PREFERENCES.enabled.tests, false, 'Test alerts is offered but off')
})

test('Test alerts starts with the statuses that need action, and the choice is remembered', () => {
  assert.deepEqual(DEFAULT_INBOX_PREFERENCES.testAlerts, { sharp: true, fewer: true, below: true, stale: false })
  const withStale = setInboxTestAlert(DEFAULT_INBOX_PREFERENCES, 'stale', true)
  assert.equal(withStale.testAlerts.stale, true)
  assert.equal(setInboxTestAlert(withStale, 'stale', true), withStale, 'choosing what is chosen changes nothing')
  assert.equal(DEFAULT_INBOX_PREFERENCES.testAlerts.stale, false, 'the defaults are not changed')

  saveInboxPreferences(setInboxTestAlert(withStale, 'below', false))
  assert.deepEqual(loadInboxPreferences().testAlerts, { sharp: true, fewer: true, below: false, stale: true })

  storage.set(INBOX_PREFERENCES_STORAGE_KEY, JSON.stringify({ testAlerts: { sharp: false, below: 'yes', retired: true } }))
  assert.deepEqual(loadInboxPreferences().testAlerts, { sharp: false, fewer: true, below: true, stale: false }, 'a missing or invalid choice uses the default')
  storage.set(INBOX_PREFERENCES_STORAGE_KEY, JSON.stringify({ enabled: { 'my-prs': true } }))
  assert.deepEqual(loadInboxPreferences().testAlerts, DEFAULT_INBOX_PREFERENCES.testAlerts, 'preferences saved before Test alerts existed take the defaults')
})

test('a source can be turned on and off, and moved within the order', () => {
  const withTriage = setInboxSourceEnabled(DEFAULT_INBOX_PREFERENCES, 'triage', true)
  assert.deepEqual(sourcesOf(withTriage), ['my-prs', 'to-review', 'triage'])
  assert.equal(setInboxSourceEnabled(withTriage, 'triage', true), withTriage, 'turning on what is on changes nothing')

  const moved = moveInboxSource(withTriage, 'to-review', -1)
  assert.deepEqual(sourcesOf(moved), ['to-review', 'my-prs', 'triage'])
  assert.deepEqual(sourcesOf(moveInboxSource(moved, 'to-review', 1)), ['my-prs', 'to-review', 'triage'])
  assert.equal(moveInboxSource(DEFAULT_INBOX_PREFERENCES, DEFAULT_INBOX_PREFERENCES.order[0], -1), DEFAULT_INBOX_PREFERENCES, 'the first source cannot move earlier')
  const last = DEFAULT_INBOX_PREFERENCES.order.at(-1)
  assert.equal(moveInboxSource(DEFAULT_INBOX_PREFERENCES, last, 1), DEFAULT_INBOX_PREFERENCES, 'the last source cannot move later')
})

test('each team turns its own sources on and off, and a team that has not chosen follows the shared default', () => {
  assert.equal(isTeamSourceOn(DEFAULT_INBOX_PREFERENCES, 'alpha', 'triage'), false)
  const betaTriage = setInboxTeamSourceEnabled(DEFAULT_INBOX_PREFERENCES, 'beta', 'triage', true)
  assert.deepEqual(sourcesOf(betaTriage, 'beta'), ['my-prs', 'to-review', 'triage'])
  assert.deepEqual(sourcesOf(betaTriage, 'alpha'), ['my-prs', 'to-review'], 'another team is not affected')
  assert.equal(setInboxTeamSourceEnabled(betaTriage, 'beta', 'triage', true), betaTriage, 'choosing what is chosen changes nothing')
  assert.equal(setInboxTeamSourceEnabled(DEFAULT_INBOX_PREFERENCES, 'beta', 'to-review', true), DEFAULT_INBOX_PREFERENCES, 'nor does choosing what the default already gives')

  const alphaWithoutReview = setInboxTeamSourceEnabled(betaTriage, 'alpha', 'to-review', false)
  assert.deepEqual(sourcesOf(alphaWithoutReview, 'alpha'), ['my-prs'])
  assert.deepEqual(sourcesOf(alphaWithoutReview, 'beta'), ['my-prs', 'to-review', 'triage'])
  assert.deepEqual(sourcesOf(alphaWithoutReview, 'gamma'), ['my-prs', 'to-review'], 'a team that never chose uses the default')

  const defaultTriage = setInboxSourceEnabled(alphaWithoutReview, 'triage', true)
  assert.deepEqual(sourcesOf(defaultTriage, 'gamma'), ['my-prs', 'to-review', 'triage'])
  assert.deepEqual(sourcesOf(defaultTriage, 'alpha'), ['my-prs', 'triage'], 'a choice the team made stays')
})

test('Pipelines and Test alerts are turned on once for every team, and moved only among themselves', () => {
  const withShared = setInboxSourceEnabled(setInboxSourceEnabled(DEFAULT_INBOX_PREFERENCES, 'tests', true), 'pipelines', true)
  assert.deepEqual(getSharedInboxSources(withShared), ['pipelines', 'tests'])
  assert.deepEqual(sourcesOf(withShared), ['my-prs', 'to-review'], 'they are not team sources')

  assert.equal(canMoveInboxSource(withShared, 'queries', 1), false, 'a team source stops at the last team source')
  assert.equal(moveInboxSource(withShared, 'queries', 1), withShared)
  assert.equal(canMoveInboxSource(withShared, 'pipelines', -1), false, 'and a shared source at the first shared one')
  assert.deepEqual(getSharedInboxSources(moveInboxSource(withShared, 'tests', -1)), ['tests', 'pipelines'])

  const interleaved = { ...withShared, order: ['pipelines', 'my-prs', 'tests', 'to-review', 'sprint', 'triage', 'queries'] }
  assert.deepEqual(sourcesOf(moveInboxSource(interleaved, 'my-prs', 1)), ['to-review', 'my-prs'], 'a team source passes over a shared one')
  assert.deepEqual(getSharedInboxSources(moveInboxSource(interleaved, 'pipelines', 1)), ['tests', 'pipelines'])
})

test('turning on a source from More sources turns it on for every team shown', () => {
  const shown = ['alpha', 'beta']
  const triage = turnOnInboxSource(DEFAULT_INBOX_PREFERENCES, 'triage', shown)
  assert.deepEqual([sourcesOf(triage, 'alpha'), sourcesOf(triage, 'beta'), sourcesOf(triage, 'gamma')], [
    ['my-prs', 'to-review', 'triage'],
    ['my-prs', 'to-review', 'triage'],
    ['my-prs', 'to-review'],
  ])
  const tests = turnOnInboxSource(DEFAULT_INBOX_PREFERENCES, 'tests', shown)
  assert.deepEqual(getSharedInboxSources(tests), ['tests'])
  assert.deepEqual(tests.teamSources, {}, 'a shared source needs no team choice')
})

test('the Inbox lists the selected team until the user picks teams, and always lists at least one', () => {
  assert.deepEqual(getIncludedTeamIds(DEFAULT_INBOX_PREFERENCES, TEAMS, 'beta'), ['beta'])
  assert.deepEqual(getIncludedTeamIds(DEFAULT_INBOX_PREFERENCES, TEAMS, 'unknown'), ['alpha'], 'a selected team that is gone falls back to the first')
  assert.deepEqual(getIncludedTeamIds(DEFAULT_INBOX_PREFERENCES, [], 'beta'), [])

  const picked = setInboxIncludedTeams(DEFAULT_INBOX_PREFERENCES, TEAMS, ['gamma', 'alpha'])
  assert.deepEqual(picked.includedTeams, ['alpha', 'gamma'], 'teams keep their order in Settings')
  assert.deepEqual(getIncludedTeamIds(picked, TEAMS, 'beta'), ['alpha', 'gamma'], 'a pick does not follow the selected team')
  assert.equal(setInboxIncludedTeams(picked, TEAMS, []), picked, 'the last team cannot be taken away')
  assert.equal(setInboxIncludedTeams(picked, TEAMS, ['retired']), picked)
  assert.deepEqual(getIncludedTeamIds(picked, ['beta', 'gamma'], 'beta'), ['gamma'], 'a team that was removed is dropped')
  assert.deepEqual(getIncludedTeamIds(picked, ['beta', 'delta'], 'delta'), ['delta'], 'when none of the picks remain, the selected team shows')
})

test('a folded team is remembered', () => {
  const folded = setInboxTeamCollapsed(DEFAULT_INBOX_PREFERENCES, 'beta', true)
  assert.deepEqual(folded.collapsedTeams, ['beta'])
  assert.equal(setInboxTeamCollapsed(folded, 'beta', true), folded)
  assert.deepEqual(setInboxTeamCollapsed(folded, 'beta', false).collapsedTeams, [])
  assert.equal(setInboxTeamCollapsed(DEFAULT_INBOX_PREFERENCES, 'beta', false), DEFAULT_INBOX_PREFERENCES)
})

test('the Development board is loaded only while a source that reads it is on', () => {
  assert.equal(inboxNeedsBoard(['to-review', 'triage', 'queries']), false)
  assert.equal(inboxNeedsBoard(['my-prs', 'to-review']), true)
  assert.equal(inboxNeedsBoard(['sprint']), true)
  assert.equal(inboxNeedsBoard([]), false)
})

test('preferences round-trip, and unknown, repeated or missing values fall back without breaking the page', () => {
  const chosen = {
    ...setInboxTeamCollapsed(setInboxTeamSourceEnabled(setInboxIncludedTeams(setInboxSourceEnabled(DEFAULT_INBOX_PREFERENCES, 'pipelines', true), TEAMS, ['alpha', 'beta']), 'beta', 'queries', true), 'beta', true),
    perSection: 10,
    layout: 'cards',
    suggestMore: false,
    introDismissed: true,
  }
  saveInboxPreferences(chosen)
  assert.deepEqual(loadInboxPreferences(), chosen)

  storage.set(INBOX_PREFERENCES_STORAGE_KEY, JSON.stringify({
    enabled: { 'my-prs': false, retired: true, triage: 'yes' },
    order: ['pipelines', 'pipelines', 'retired', 'my-prs'],
    perSection: 7,
    layout: 'wall',
  }))
  const loaded = loadInboxPreferences()
  assert.equal(loaded.enabled['my-prs'], false)
  assert.equal(loaded.enabled.triage, false, 'a value that is not a boolean uses the default')
  assert.deepEqual(loaded.order.slice(0, 2), ['pipelines', 'my-prs'])
  assert.deepEqual([...loaded.order].sort(), [...DEFAULT_INBOX_PREFERENCES.order].sort(), 'a source the saved order lacks is added back')
  assert.equal(loaded.perSection, 5)
  assert.equal(loaded.layout, 'stacked')

  for (const damaged of ['not json', '42', 'null', '[]']) {
    storage.set(INBOX_PREFERENCES_STORAGE_KEY, damaged)
    assert.deepEqual(sourcesOf(loadInboxPreferences()), ['my-prs', 'to-review'], damaged)
  }
})

test('preferences saved before teams could be listed together apply to every team, and a damaged team choice is ignored', () => {
  storage.set(INBOX_PREFERENCES_STORAGE_KEY, JSON.stringify({ enabled: { 'my-prs': true, 'to-review': false, triage: true } }))
  const before = loadInboxPreferences()
  assert.equal(before.includedTeams, null, 'only the selected team shows, as it did')
  assert.deepEqual(before.collapsedTeams, [])
  assert.deepEqual([sourcesOf(before, 'alpha'), sourcesOf(before, 'beta')], [['my-prs', 'triage'], ['my-prs', 'triage']])

  storage.set(INBOX_PREFERENCES_STORAGE_KEY, JSON.stringify({
    teamSources: { alpha: { triage: true, 'to-review': 'no', pipelines: true, retired: true }, beta: { pipelines: true }, gamma: 4, delta: null },
    includedTeams: ['alpha', 7, 'alpha', 'beta'],
    collapsedTeams: 'beta',
  }))
  const damaged = loadInboxPreferences()
  assert.deepEqual(damaged.teamSources, { alpha: { triage: true } }, 'only team sources with a true or false are kept')
  assert.deepEqual(damaged.includedTeams, ['alpha', 'beta'])
  assert.deepEqual(damaged.collapsedTeams, [])
  storage.set(INBOX_PREFERENCES_STORAGE_KEY, JSON.stringify({ includedTeams: 'alpha' }))
  assert.equal(loadInboxPreferences().includedTeams, null)
})

test('preferences saved with Your move carry over to My pull requests, which replaced it', () => {
  const load = (saved: unknown) => {
    storage.set(INBOX_PREFERENCES_STORAGE_KEY, JSON.stringify(saved))
    return loadInboxPreferences()
  }
  const before = load({ enabled: { 'your-move': true, 'my-prs': true, 'to-review': true, triage: true }, order: ['triage', 'to-review', 'your-move', 'my-prs', 'pipelines', 'sprint'] })
  assert.deepEqual(sourcesOf(before), ['triage', 'to-review', 'my-prs'], 'the section keeps the earlier of the two places')
  assert.equal(before.order.filter((id: string) => id === 'my-prs').length, 1)
  assert.deepEqual([...before.order].sort(), [...DEFAULT_INBOX_PREFERENCES.order].sort())

  assert.equal(load({ enabled: { 'your-move': false, 'my-prs': true } }).enabled['my-prs'], true, 'either one being on keeps the section on')
  assert.equal(load({ enabled: { 'your-move': false, 'my-prs': false } }).enabled['my-prs'], false)
  assert.equal(load({ enabled: { 'your-move': false } }).enabled['my-prs'], false, 'a lone old choice still applies')
  assert.equal(load({ enabled: {} }).enabled.queries, false, 'Queries is offered but off')
})

test('unavailable storage never breaks loading or saving', () => {
  storageThrows = true
  assert.deepEqual(loadInboxPreferences(), DEFAULT_INBOX_PREFERENCES)
  assert.deepEqual(loadInboxHidden(NOW), {})
  assert.doesNotThrow(() => saveInboxPreferences(DEFAULT_INBOX_PREFERENCES))
  assert.doesNotThrow(() => saveInboxHidden({}))
})

test('a snoozed item stays away until the snooze ends, and a dismissed one until it changes', () => {
  const tomorrow = snoozeUntil(NOW, 1)
  assert.equal(tomorrow, new Date(2026, 4, 21).getTime(), 'until tomorrow is the next local midnight')
  assert.equal(snoozeUntil(NOW, 7), tomorrow + 6 * DAY)

  const snoozed = hideInboxItem({}, 'a', 'one', NOW, tomorrow)
  assert.equal(isInboxItemHidden(snoozed, 'a', 'one', NOW), true)
  assert.equal(isInboxItemHidden(snoozed, 'a', 'two', NOW), true, 'a snooze holds even when the item changed')
  assert.equal(isInboxItemHidden(snoozed, 'a', 'one', tomorrow), false)

  const dismissed = hideInboxItem({}, 'a', 'one', NOW)
  assert.equal(isInboxItemHidden(dismissed, 'a', 'one', NOW + 30 * DAY), true)
  assert.equal(isInboxItemHidden(dismissed, 'a', 'two', NOW), false, 'a dismissed item comes back when it changes')
  assert.equal(isInboxItemHidden(dismissed, 'b', 'one', NOW), false)
})

test('restoring an item brings it back, and ended snoozes and old dismissals are forgotten', () => {
  let hidden = hideInboxItem({}, 'old-dismissal', 'x', NOW - 100 * DAY)
  hidden = hideInboxItem(hidden, 'ended-snooze', 'x', NOW - 3 * DAY, NOW - DAY)
  hidden = hideInboxItem(hidden, 'live-snooze', 'x', NOW, NOW + DAY)
  hidden = hideInboxItem(hidden, 'recent-dismissal', 'x', NOW - 10 * DAY)
  assert.deepEqual(Object.keys(pruneInboxHidden(hidden, NOW)), ['live-snooze', 'recent-dismissal'])

  const unchanged = pruneInboxHidden(pruneInboxHidden(hidden, NOW), NOW)
  assert.deepEqual(Object.keys(unchanged), ['live-snooze', 'recent-dismissal'])
  assert.equal(restoreInboxItem(unchanged, 'live-snooze')['live-snooze'], undefined)
  assert.equal(restoreInboxItem(unchanged, 'never-hidden'), unchanged)

  saveInboxHidden(hidden)
  assert.deepEqual(Object.keys(loadInboxHidden(NOW)), ['live-snooze', 'recent-dismissal'], 'loading prunes')
  storage.set(INBOX_HIDDEN_STORAGE_KEY, JSON.stringify({ good: { signature: 's', savedAt: NOW }, bad: { signature: 4 }, worse: null }))
  assert.deepEqual(Object.keys(loadInboxHidden(NOW)), ['good'])
  storage.set(INBOX_HIDDEN_STORAGE_KEY, 'not json')
  assert.deepEqual(loadInboxHidden(NOW), {})
})

test('items put away under Your move stay put away under My pull requests', () => {
  storage.set(INBOX_HIDDEN_STORAGE_KEY, JSON.stringify({
    'your-move:41': { signature: 'Active|0', savedAt: NOW },
    'triage:7': { signature: 's', savedAt: NOW },
  }))
  const hidden = loadInboxHidden(NOW)
  assert.deepEqual(Object.keys(hidden).sort(), ['my-prs:41', 'triage:7'])
  assert.equal(isInboxItemHidden(hidden, 'my-prs:41', 'Active|0', NOW), true)
})
