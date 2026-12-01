import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const values = new Map<string, string>()
const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  },
})
const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(async () => {
  await server.close()
  if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})
const {
  DEFAULT_SAVED_QUERY_OPTIONS,
  loadPinnedQueryIds,
  loadSavedQueryOptions,
  markSavedQuerySeen,
  pinnedQueriesStorageKey,
  queryVisitStorageKey,
  recordSavedQueryVisit,
  savePinnedQueryIds,
  saveSavedQueryOptions,
  savedQueryOptionsKey,
} = await server.ssrLoadModule('/src/features/standup/utils/savedQueries.ts')
const { daysSinceActivity, getWaitingTagMatches, isActivityWithinDays, isQuietActivity } =
  await server.ssrLoadModule('/src/features/standup/utils/savedQueryActivity.ts')
const { buildTeamDataExport, parseImportedTeamData } = await server.ssrLoadModule('/src/teamDataTransfer.ts')
const { createDefaultAssignmentOptions, createDefaultQaOptions } =
  await server.ssrLoadModule('/src/features/standup/utils/standupOptionDefaults.ts')
const { createDefaultBacklogOptions } = await server.ssrLoadModule('/src/features/standup/utils/backlogOptions.ts')
const { loadTeamProfilesWithDefaultsAndRecovery } = await server.ssrLoadModule('/src/defaultTeamSeed.ts')

const SERVICE_CASES_QUERY_ID = '348eb859-5ad0-4ced-a9b2-93b37077a2f5'

test('pinned query IDs are saved per team without duplicates; a team never saved shows its project’s earlier pins', () => {
  const one = { id: 'one', orgName: 'Org', projectName: 'Project' }
  const two = { id: 'two', orgName: 'org', projectName: 'project' }
  values.set('standup:saved-queries', JSON.stringify([{ org: 'org', project: 'project', ids: ['earlier'] }]))
  assert.deepEqual(loadPinnedQueryIds(one), ['earlier'])
  savePinnedQueryIds('one', ['first', 'first', 'second'])
  assert.deepEqual(loadPinnedQueryIds(one), ['first', 'second'])
  assert.deepEqual(loadPinnedQueryIds(two), ['earlier'], 'another team in the same project is unaffected')
  savePinnedQueryIds('two', [])
  assert.deepEqual(loadPinnedQueryIds(two), [], 'unpinning everything does not bring the earlier pins back')
  assert.deepEqual(loadPinnedQueryIds({ id: 'three', orgName: 'org', projectName: 'Other' }), [])
})

test('team data carries normalized pinned query IDs; older exports omit them and invalid IDs are rejected', () => {
  const payload = buildTeamDataExport({
    teamProfile: {
      id: 'team', orgName: 'org', projectName: 'project', displayName: 'Team', areaPath: 'project\\Team',
      iterationPath: 'project', teamName: 'Team', repoName: 'repo',
    },
    assignmentOptions: createDefaultAssignmentOptions(), assignmentTagRules: [], qaOptions: createDefaultQaOptions(),
    backlogOptions: createDefaultBacklogOptions(), pinnedQueryIds: [SERVICE_CASES_QUERY_ID.toUpperCase(), SERVICE_CASES_QUERY_ID],
  })
  assert.deepEqual(parseImportedTeamData(JSON.stringify(payload)).pinnedQueryIds, [SERVICE_CASES_QUERY_ID])
  const { pinnedQueryIds: _omitted, ...older } = payload
  assert.equal('pinnedQueryIds' in parseImportedTeamData(JSON.stringify(older)), false)
  for (const pinnedQueryIds of [null, SERVICE_CASES_QUERY_ID, ['not-a-query-id'], [42]]) {
    assert.throws(() => parseImportedTeamData(JSON.stringify({ ...payload, pinnedQueryIds })), /pinned queries/)
  }
})

test('first run pins the service cases query for the bundled ProjectWise Web team only', () => {
  const { profiles } = loadTeamProfilesWithDefaultsAndRecovery()
  const web = profiles.find((team: { id: string }) => team.id === 'pw-web')
  const explorer = profiles.find((team: { id: string }) => team.id === 'pw-explorer')
  assert.deepEqual(loadPinnedQueryIds(web), [SERVICE_CASES_QUERY_ID])
  assert.equal(values.get(pinnedQueriesStorageKey('pw-explorer')), undefined)
  assert.deepEqual(loadPinnedQueryIds(explorer), [])
})

test('a first visit has no new IDs; later results compare to the last completed day and same-day additions stay new', () => {
  const org = 'org', project = 'project', queryId = 'abc'
  const yesterday = new Date(2026, 10, 29, 9).getTime()
  const today = new Date(2026, 10, 30, 9).getTime()
  assert.deepEqual(recordSavedQueryVisit(org, project, queryId, [1, 2], yesterday), {
    baselineAt: yesterday, baselineIds: [1, 2], newIds: [],
  })
  const firstToday = recordSavedQueryVisit(org, project, queryId, [1, 2, 3], today)
  assert.deepEqual(firstToday, { baselineAt: yesterday, baselineIds: [1, 2], newIds: [3] })
  assert.deepEqual(recordSavedQueryVisit(org, project, queryId, [1, 2, 3, 4], today + 60_000), {
    baselineAt: yesterday, baselineIds: [1, 2], newIds: [3, 4],
  })
  assert.equal(localStorage.getItem(queryVisitStorageKey(org, project, queryId)) !== null, true)
})

test('a same-day first-visit addition is new relative to the first result snapshot', () => {
  const org = 'org', project = 'project', queryId = 'first-day'
  const now = new Date(2026, 10, 30, 9).getTime()
  recordSavedQueryVisit(org, project, queryId, [1, 2], now)
  assert.deepEqual(recordSavedQueryVisit(org, project, queryId, [1, 2, 3], now + 60_000), {
    baselineAt: now, baselineIds: [1, 2], newIds: [3],
  })
})

test('marking the current result set as seen makes it the next baseline', () => {
  const org = 'org', project = 'project', queryId = 'seen'
  const now = new Date(2026, 10, 30, 10).getTime()
  markSavedQuerySeen(org, project, queryId, [10, 11], now)
  assert.deepEqual(recordSavedQueryVisit(org, project, queryId, [10, 11, 12], now + 60_000), {
    baselineAt: now, baselineIds: [10, 11], newIds: [12],
  })
})

test('query display options persist per organization, project, and query', () => {
  const options = {
    hiddenColumns: ['System.State', 'System.Tags'],
    columnOrder: ['System.ChangedDate', 'System.Title'],
    waitingTags: ['Waiting on customer'],
    quietThresholdDays: 14,
  }
  saveSavedQueryOptions('org', 'project', 'query-a', options)
  assert.deepEqual(loadSavedQueryOptions('ORG', 'PROJECT', 'query-a'), options)
  assert.deepEqual(loadSavedQueryOptions('org', 'project', 'query-b'), DEFAULT_SAVED_QUERY_OPTIONS)
  assert.notEqual(savedQueryOptionsKey('org', 'project', 'query-a'), savedQueryOptionsKey('org', 'other', 'query-a'))
})

test('corrupt pinned-query and daily history storage is surfaced without overwriting it', () => {
  const team = { id: 'corrupt', orgName: 'org', projectName: 'project' }
  values.set(pinnedQueriesStorageKey(team.id), '{')
  assert.throws(() => loadPinnedQueryIds(team), /preferences are unreadable/)
  assert.throws(() => savePinnedQueryIds(team.id, ['new-query']), /preferences are unreadable/)
  assert.equal(values.get(pinnedQueriesStorageKey(team.id)), '{')
  values.set('standup:saved-queries', '{')
  assert.throws(() => loadPinnedQueryIds({ ...team, id: 'never-saved' }), /preferences are unreadable/)
  values.set(queryVisitStorageKey('org', 'project', 'corrupt'), '{')
  assert.throws(() => recordSavedQueryVisit('org', 'project', 'corrupt', [1]), /history is unreadable/)
})

test('activity windows include the last seven days but exclude older, missing, and invalid activity dates', () => {
  const now = new Date(2026, 10, 30, 12).getTime()
  assert.equal(daysSinceActivity(new Date(now - 6 * 86_400_000).toISOString(), now), 6)
  assert.equal(isActivityWithinDays(new Date(now - 6 * 86_400_000).toISOString(), 7, now), true)
  assert.equal(isActivityWithinDays(new Date(now - 7 * 86_400_000).toISOString(), 7, now), false)
  assert.equal(isActivityWithinDays(undefined, 7, now), false)
  assert.equal(isActivityWithinDays('invalid date', 7, now), false)
})

test('an item is quiet from the threshold day without a change, unless it has a waiting tag', () => {
  const now = new Date(2026, 10, 30, 12).getTime()
  const changed = (days: number) => new Date(now - days * 86_400_000).toISOString()
  assert.equal(isQuietActivity(changed(6), 7, false, now), false)
  assert.equal(isQuietActivity(changed(7), 7, false, now), true)
  assert.equal(isQuietActivity(changed(30), 7, true, now), false)
  assert.equal(isQuietActivity(undefined, 7, false, now), false)
  assert.deepEqual(getWaitingTagMatches(['Bug', 'Waiting on Customer'], ['waiting on customer', 'Blocked']), ['Waiting on Customer'])
  assert.deepEqual(getWaitingTagMatches(undefined, ['Blocked']), [])
})
