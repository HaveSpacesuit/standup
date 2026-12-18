import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { PullRequestChecksSummary, TriageItem, WorkItemPullRequestSummary, WorkItemSummary } from '../src/ado/types.ts'
import { buildRecovery, today } from './sprintRecoveryScenario.ts'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { countTriageQueueRest, describeTriageAllClear, describeTriageBaseline, filterInboxEntries, getFailedPipelineEntries, getMyPullRequestEntries, getQueryEntries, getSprintEntries, getTestAlertDetails, getTestAlertEntries, getToReviewEntries, getTriageEntries, isPullRequestEntry, isWorkItemEntry, matchesInboxFilter } =
  await server.ssrLoadModule('/src/features/standup/utils/inboxEntries.ts')
const { groupTriageInbox } = await server.ssrLoadModule('/src/features/standup/utils/triageInbox.ts')
const { isTriageCleared } = await server.ssrLoadModule('/src/features/standup/utils/triageRules.ts')
const { createTestTimeAxis, testPipelineHealth } = await server.ssrLoadModule('/src/features/standup/utils/testHealth.ts')
const { countDraftPullRequests } = await server.ssrLoadModule('/src/features/standup/utils/assignmentPullRequests.ts')
const { getAssignmentRows, resolveViewer } = await server.ssrLoadModule('/src/features/standup/utils/myAssignments.ts')
const { hideInboxItem, snoozeUntil } = await server.ssrLoadModule('/src/features/standup/utils/inboxPreferences.ts')
const { getSprintRecovery } = await server.ssrLoadModule('/src/features/standup/utils/sprintRecoveryInput.ts')

const me = { id: 'me', displayName: 'Ada Lovelace', uniqueName: 'ada@example.com' }
const SPRINT = 'Sprint 5'
const NOW = Date.parse('2026-05-20T10:00:00')

function item(overrides: Partial<WorkItemSummary> & { id: number }): WorkItemSummary {
  return {
    title: `Item ${overrides.id}`,
    status: 'Active',
    state: 'Active',
    sprintName: SPRINT,
    assignedTo: { displayName: me.displayName, uniqueName: me.uniqueName },
    ...overrides,
  }
}

const checks = (state: 'passing' | 'failing' | 'pending'): PullRequestChecksSummary => ({
  state,
  total: 1,
  passing: state === 'passing' ? 1 : 0,
  pending: state === 'pending' ? 1 : 0,
  failing: state === 'failing' ? 1 : 0,
  failingNames: state === 'failing' ? ['build'] : [],
  checks: [{ name: 'build', state, optional: false, expired: false, source: 'build' }],
})

function boardPullRequest(overrides: Partial<WorkItemPullRequestSummary> = {}): WorkItemPullRequestSummary {
  return {
    id: 900,
    title: 'A pull request',
    url: 'https://dev.azure.com/org/project/_git/repo/pullrequest/900',
    status: 'active',
    approvalCount: 0,
    reviewPolicy: { requiredApprovals: 1, state: 'pending' },
    checks: checks('pending'),
    ...overrides,
  }
}

const rowsOf = (items: WorkItemSummary[]) => getAssignmentRows(items, resolveViewer(me, []), { currentIterationName: SPRINT })

const author = { id: 'someone-else', displayName: 'Grace Hopper' }
function teamPullRequest(overrides: Record<string, unknown> = {}) {
  const id = (overrides.id as number | undefined) ?? 1
  return {
    id,
    title: `PR ${id}`,
    url: `https://dev.azure.com/org/project/_git/repo/pullrequest/${id}`,
    repositoryName: 'repo',
    targetBranch: 'main',
    createdAt: '2026-05-01T00:00:00Z',
    author,
    isDraft: false,
    reviewers: [{ id: 'reviewer', isContainer: false, vote: 0 }],
    summary: {
      id,
      title: `PR ${id}`,
      url: `https://dev.azure.com/org/project/_git/repo/pullrequest/${id}`,
      reviewPolicy: { requiredApprovals: 1, state: 'pending' },
      checks: { state: 'none', total: 0, passing: 0, pending: 0, failing: 0, failingNames: [], checks: [] },
    },
    linkedWorkItems: [],
    workItemsUnavailable: false,
    ...overrides,
  }
}
const mine = (overrides: Record<string, unknown> = {}) => teamPullRequest({ author: { id: 'ME', displayName: 'Ada' }, ...overrides })
const withSummary = (id: number, summary: Record<string, unknown>) => ({ summary: { ...teamPullRequest({ id }).summary, ...summary } })

type Inbox = ReadonlyMap<number, readonly ReturnType<typeof teamPullRequest>[]>
function myEntries({ items = [], pullRequests = [], inbox = new Map() }: { items?: WorkItemSummary[]; pullRequests?: unknown[]; inbox?: Inbox }) {
  return getMyPullRequestEntries({
    rows: countDraftPullRequests(rowsOf(items), inbox),
    pullRequests,
    inboxPullRequests: inbox,
    currentUserId: 'me',
    currentIterationName: SPRINT,
  })
}
const keys = (entries: { key: string }[]) => entries.map((entry) => entry.key)

test('My pull requests lists the work items that are the viewer’s move, the most urgent first', () => {
  const entries = myEntries({
    items: [
      item({ id: 1, status: 'Active' }),
      item({ id: 2, status: 'Review', state: 'Code review' }),
      item({ id: 3, status: 'Active', state: 'Failed testing' }),
      item({ id: 4, status: 'Done', state: 'Done' }),
    ],
  })
  assert.deepEqual(keys(entries), ['my-prs:3', 'my-prs:2'])
  assert.ok(entries.every(isWorkItemEntry) && !entries.some(isPullRequestEntry))
})

test('a My pull requests item comes back when its pull request goes from failing to ready', () => {
  const [failing] = myEntries({ items: [item({ id: 5, activePullRequests: [boardPullRequest({ checks: checks('failing') })] })] })
  const ready = boardPullRequest({ checks: checks('passing'), approvalCount: 1, reviewPolicy: { requiredApprovals: 1, state: 'passing' } })
  const [fixed] = myEntries({ items: [item({ id: 5, activePullRequests: [ready] })] })
  assert.ok(failing && fixed)
  assert.notEqual(failing.signature, fixed.signature)
  assert.match(failing.searchText, /Item 5/)
})

test('My pull requests leaves out the viewer’s draft pull requests, and an item in review with only a draft', () => {
  const draft = mine({ id: 1, isDraft: true, linkedWorkItems: [{ id: 6 }] })
  const entries = myEntries({
    items: [item({ id: 6, status: 'Review', state: 'Code review' })],
    pullRequests: [draft, mine({ id: 2, isDraft: true })],
    inbox: new Map([[6, [draft]]]),
  })
  assert.deepEqual(entries, [])
})

test('My pull requests keeps the viewer’s own pull requests that have a next step for them, the most urgent first', () => {
  const failing = mine({ id: 2, ...withSummary(2, { checks: checks('failing') }) })
  const feedback = mine({ id: 3, ...withSummary(3, { reviewState: 'waiting-for-author' }) })
  const mergeable = { mergeStatus: 'succeeded', lastMergeSourceCommitId: 'abc' }
  const reviewed = { reviewPolicy: { requiredApprovals: 1, state: 'passing' } }
  const ready = mine({ id: 4, createdAt: '2026-04-01T00:00:00Z', ...mergeable, ...withSummary(4, { ...reviewed, checks: checks('passing') }) })
  const expiredCheck = (extra: Record<string, unknown>) => ({
    ...checks('passing'),
    checks: [{ name: 'build', state: 'passing', optional: false, expired: true, source: 'build', ...extra }],
  })
  const rerun = mine({ id: 5, ...mergeable, ...withSummary(5, { ...reviewed, checks: expiredCheck({ evaluationId: 'e', buildId: 9 }) }) })
  const noReviewers = mine({ id: 6, reviewers: [] })

  const entries = myEntries({ pullRequests: [noReviewers, rerun, ready, feedback, failing] })
  assert.deepEqual(entries.map((entry: { value: { pr: { id: number } } }) => entry.value.pr.id), [2, 3, 4, 5, 6], 'equally urgent ones go the oldest first')
  assert.ok(entries.every(isPullRequestEntry) && !entries.some(isWorkItemEntry))
  assert.deepEqual(keys(entries).map((key) => key.split(':')[0]), Array(5).fill('my-prs'))
})

test('My pull requests leaves out a pull request that only waits on others, or whose only news is an expired validation', () => {
  const waiting = mine({ id: 3 })
  const expiredOnly = mine({
    id: 5,
    ...withSummary(5, { checks: { ...checks('passing'), checks: [{ name: 'build', state: 'passing', optional: false, expired: true, source: 'build' }] } }),
  })
  const someoneElses = teamPullRequest({ id: 4, ...withSummary(4, { checks: checks('failing') }) })
  assert.deepEqual(myEntries({ pullRequests: [waiting, expiredOnly, someoneElses] }), [])
  assert.deepEqual(getMyPullRequestEntries({
    rows: [], pullRequests: [mine({ id: 2, ...withSummary(2, { checks: checks('failing') }) })], inboxPullRequests: new Map(), currentUserId: undefined, currentIterationName: SPRINT,
  }), [], 'nothing is listed without knowing who the viewer is')
})

test('My pull requests lists a pull request once, under the item that already shows it', () => {
  const failing = mine({ id: 7, ...withSummary(7, { checks: checks('failing') }), linkedWorkItems: [{ id: 8 }] })
  const listed = boardPullRequest({ id: 7, checks: checks('failing') })
  const entries = myEntries({
    items: [item({ id: 8, status: 'Active', activePullRequests: [listed] })],
    pullRequests: [failing],
    inbox: new Map([[8, [failing]]]),
  })
  assert.deepEqual(keys(entries), ['my-prs:8'])
})

test('To review lists the pull requests ready for the viewer, the oldest first', () => {
  const asReviewer = (id: number, createdAt: string, vote = 0) => teamPullRequest({ id, createdAt, reviewers: [{ id: 'ME', isContainer: false, vote }] })
  const entries = getToReviewEntries([asReviewer(1, '2026-05-10T00:00:00Z'), asReviewer(2, '2026-05-02T00:00:00Z'), asReviewer(3, '2026-05-01T00:00:00Z', 10), teamPullRequest({ id: 4 })], 'me')
  assert.deepEqual(entries.map((entry: { value: { pr: { id: number } } }) => entry.value.pr.id), [2, 1])
})

test('a pull request entry comes back when the author pushes again', () => {
  const failing = (commit: string) => mine({ id: 7, lastMergeSourceCommitId: commit, ...withSummary(7, { checks: checks('failing') }) })
  const [before] = myEntries({ pullRequests: [failing('aaa')] })
  const [after] = myEntries({ pullRequests: [failing('bbb')] })
  assert.equal(before.key, after.key)
  assert.notEqual(before.signature, after.signature)
})

test('the quick filter needs every word, and put-away items are counted, not listed', () => {
  assert.equal(matchesInboxFilter('Fix login redirect', 'login fix'), true)
  assert.equal(matchesInboxFilter('Fix login redirect', 'login payments'), false)
  assert.equal(matchesInboxFilter('anything', '  '), true)

  const entries = [
    { key: 'a', signature: '1', searchText: 'alpha', value: 1 },
    { key: 'b', signature: '1', searchText: 'beta', value: 2 },
    { key: 'c', signature: '1', searchText: 'gamma', value: 3 },
  ]
  let hidden = hideInboxItem({}, 'a', '1', NOW)
  hidden = hideInboxItem(hidden, 'b', '1', NOW, snoozeUntil(NOW, 1))
  const result = filterInboxEntries(entries, { hidden, filter: '', now: NOW })
  assert.deepEqual(result.visible.map((entry: { key: string }) => entry.key), ['c'])
  assert.deepEqual(result.hiddenKeys, ['a', 'b'])
  assert.deepEqual(filterInboxEntries(entries, { hidden, filter: 'gamma', now: NOW }).visible.map((entry: { key: string }) => entry.key), ['c'])
  assert.deepEqual(filterInboxEntries(entries, { hidden, filter: 'alpha', now: NOW }).visible, [], 'a filter never brings back a put-away item')
  assert.deepEqual(filterInboxEntries(entries, { hidden, filter: '', now: snoozeUntil(NOW, 1) }).hiddenKeys, ['a'], 'a snooze ends')
})

const triageNow = new Date(2026, 3, 30, 10).getTime()
const triageVisit = new Date(2026, 3, 29, 17).getTime()
const filedAt = (day: number, hour = 9) => new Date(2026, 3, day, hour).toISOString()
function triageItem(id: number, createdAt: string, overrides: Partial<TriageItem> = {}): TriageItem {
  return {
    id, title: `Triage ${id}`, workItemType: 'Bug', state: 'New', inInitialState: true, createdAt,
    tags: ['Triage'], reasons: ['Tag: Triage'], workItemUrl: `https://dev.azure.com/org/Project/_workitems/edit/${id}`,
    ...overrides,
  }
}

test('Triage lists the items new since the last visit, without the cleared or the waiting ones', () => {
  const fresh = triageItem(1, filedAt(30))
  const older = triageItem(2, filedAt(25))
  const cleared = triageItem(3, filedAt(30, 9), { tags: [], reasons: [], clearedFrom: { reasons: ['Tag: Triage'], tags: ['Triage'] } })
  const waiting = triageItem(4, filedAt(30, 8), { tags: ['Triage', 'Needs Info'], history: { tagsAdded: { 'needs info': { at: filedAt(30, 9) } } } })
  const items = [older, fresh, cleared, waiting]

  const entries = getTriageEntries(items, ['Needs Info'], triageVisit)
  assert.deepEqual(entries.map((entry: { key: string }) => entry.key), ['triage:1'])
  assert.equal(entries[0].signature, fresh.createdAt)
  assert.deepEqual(getTriageEntries(items, ['Needs Info'], triageNow), [], 'nothing arrived after the visit')
})

test('Triage lists what the Triage page lists as new since the last visit, and nothing before a first visit', () => {
  const waitingTags = ['Needs Info']
  const items = [
    triageItem(1, filedAt(30)),
    triageItem(2, filedAt(28)),
    triageItem(3, filedAt(20)),
    triageItem(4, filedAt(30, 8), { tags: ['Triage', 'Needs Info'], history: { tagsAdded: { 'needs info': { at: filedAt(30, 9) } } } }),
    triageItem(5, filedAt(30), { tags: [], reasons: [], clearedFrom: { reasons: ['Tag: Triage'], tags: ['Triage'] } }),
  ]
  const keys = (entries: { key: string }[]) => entries.map((entry) => entry.key)
  const onPage = (lastVisit: number | null) => groupTriageInbox(items, waitingTags, lastVisit)
    .find(({ key }: { key: string }) => key === 'new')?.items
    .filter((candidate: TriageItem) => !isTriageCleared(candidate))
    .map(({ id }: TriageItem) => `triage:${id}`) ?? []

  for (const lastVisit of [null, new Date(2026, 3, 1).getTime(), new Date(2026, 3, 25).getTime(), triageVisit, triageNow]) {
    assert.deepEqual(keys(getTriageEntries(items, waitingTags, lastVisit)), onPage(lastVisit), `a visit at ${lastVisit}`)
  }
  assert.deepEqual(keys(getTriageEntries(items, waitingTags, new Date(2026, 3, 1).getTime())), ['triage:3', 'triage:2', 'triage:1'], 'the longest waiting first')
  assert.deepEqual(keys(getTriageEntries(items, waitingTags, new Date(2026, 3, 25).getTime())), ['triage:2', 'triage:1'])
  assert.deepEqual(getTriageEntries(items, waitingTags, null), [], 'nothing counts as new before a first visit, even what arrived this week')
})

test('Triage says what the queue still holds when nothing in it is new', () => {
  const seen = triageItem(1, filedAt(28))
  const waiting = triageItem(2, filedAt(28), { tags: ['Triage', 'Needs Info'], history: { tagsAdded: { 'needs info': { at: filedAt(28, 10) } } } })
  const cleared = triageItem(3, filedAt(28), { tags: [], reasons: [], clearedFrom: { reasons: ['Tag: Triage'], tags: ['Triage'] } })
  const fresh = triageItem(4, filedAt(30))
  const items = [seen, waiting, cleared]

  assert.deepEqual(getTriageEntries(items, ['Needs Info'], triageVisit), [], 'the Inbox lists only what is new')
  assert.deepEqual(countTriageQueueRest(items, ['Needs Info'], triageVisit), { todo: 1, waiting: 1 }, 'while the Triage page still has these')
  assert.deepEqual(countTriageQueueRest([...items, fresh], ['Needs Info'], triageVisit), { todo: 1, waiting: 1 }, 'a new item is listed, not counted again')
  assert.deepEqual(countTriageQueueRest([...items, fresh], ['Needs Info'], null), { todo: 2, waiting: 1 }, 'with no earlier visit nothing is new, so all of the queue is still to triage')
  assert.equal(describeTriageAllClear({ todo: 5, waiting: 2 }), 'Nothing new in triage. 5 still to triage and 2 waiting on others.')
  assert.equal(describeTriageAllClear({ todo: 0, waiting: 2 }), 'Nothing new in triage. 2 waiting on others.')
  assert.equal(describeTriageAllClear({ todo: 1, waiting: 0 }), 'Nothing new in triage. 1 still to triage.')
  assert.equal(describeTriageAllClear({ todo: 0, waiting: 0 }), undefined, 'an empty queue keeps the plain all-clear line')
})

test('Triage says what new is measured from, as the Triage page does', () => {
  assert.match(describeTriageBaseline(triageVisit, triageNow), /^New since yesterday 5:00\sPM$/)
  assert.match(describeTriageBaseline(new Date(2026, 3, 30, 9, 5).getTime(), triageNow), /^New since 9:05\sAM$/)
  assert.equal(describeTriageBaseline(null, triageNow), 'No earlier visit to Triage, so nothing counts as new yet.')
})

test('Pipelines lists the watched pipelines whose latest run failed in the last day, the newest failure first', () => {
  const hour = 3_600_000
  const watch = (id: string) => ({ id, name: `Pipeline ${id}`, shortName: id })
  const run = (id: number, hoursAgo: number, outcome: string) => ({ id, name: `Run ${id}`, outcome, finished: NOW - hoursAgo * hour, url: `https://dev.azure.com/run/${id}` })
  const histories = [
    { watch: watch('a'), runs: [run(1, 5, 'passed'), run(2, 3, 'failed')] },
    { watch: watch('b'), runs: [run(3, 4, 'failed'), run(4, 1, 'passed')] },
    { watch: watch('c'), runs: [run(5, 30, 'failed')] },
    { watch: watch('d'), runs: [run(6, 1, 'failed')] },
    { watch: watch('e'), runs: [] },
  ]
  const entries = getFailedPipelineEntries(histories, NOW)
  assert.deepEqual(entries.map((entry: { key: string }) => entry.key), ['pipelines:d', 'pipelines:a'], 'a later pass means it recovered, and a day-old failure is stale')
  assert.deepEqual(entries.map((entry: { signature: string }) => entry.signature), ['6', '2'], 'a new failed run brings a dismissed pipeline back')
  assert.deepEqual(getFailedPipelineEntries(undefined, NOW), [])
})

const sprintForecast = (projected: number) => ({
  status: 'ready',
  start: { complete: 10, inProgress: 30, notStarted: 60, total: 100 },
  current: { complete: 30, inProgress: 30, notStarted: 40, total: 100 },
  projected: { complete: projected, inProgress: 30, notStarted: 100 - projected - 30, total: 100 },
  addedEffort: 0,
  removedEffort: 0,
})

test('Sprint at risk shows only a sprint projected to miss its scope, with every one of Sprint recovery’s ideas', () => {
  const recovery = buildRecovery(getSprintRecovery)
  assert.deepEqual(getSprintEntries(sprintForecast(80), recovery, 'S1', {}, today, 'T1'), [], 'on track')
  assert.deepEqual(getSprintEntries({ status: 'unavailable', reason: 'No sprint' }, recovery, 'S1', {}, today, 'T1'), [])

  const [entry] = getSprintEntries(sprintForecast(54), recovery, 'S1', {}, today, 'T1')
  assert.equal(entry.key, 'sprint:T1:S1')
  assert.equal(entry.value.share, 0.54)
  assert.ok(entry.value.ideas.length > 0)
  const total = entry.value.ideas.length
  assert.match(entry.value.ideas[0].title, /^Item \d$/)
  assert.notEqual(entry.signature, getSprintEntries(sprintForecast(34), recovery, 'S1', {}, today, 'T1')[0].signature, 'it comes back when the sprint slips further')

  const first = entry.value.ideas[0]
  const [snoozed] = getSprintEntries(sprintForecast(54), recovery, 'S1', { [first.key]: { until: '2026-10-21', count: 1 } }, today, 'T1')
  assert.equal(snoozed.value.ideas.length, total - 1)
  assert.ok(snoozed.value.ideas.every((idea: { key: string }) => idea.key !== first.key), 'an idea snoozed on Development stays out')

  const [bare] = getSprintEntries(sprintForecast(54), null, null, {}, today, 'T1')
  assert.deepEqual([bare.key, bare.value.ideas], ['sprint:T1:current', []], 'the forecast alone still shows')
  assert.equal(getSprintEntries(sprintForecast(54), recovery, 'S1', {}, today, 'T2')[0].key, 'sprint:T2:S1', 'two teams on one sprint put it away separately')
})

test('Queries lists the work items new in a pinned query, the most recently changed first', () => {
  const day = (hour: number) => new Date(2026, 4, 20, hour).toISOString()
  const found = (id: number, recentActivityAt: string | undefined, queryNames: string[]) => ({ item: item({ id, recentActivityAt, tags: ['Customer'] }), queryNames })
  const at = new Date(2026, 4, 20, 12).getTime()
  const entries = getQueryEntries([found(1, day(8), ['Bugs']), found(2, day(10), ['Bugs', 'Support']), found(3, undefined, ['Support'])], at)
  assert.deepEqual(keys(entries), ['queries:2', 'queries:1', 'queries:3'])
  assert.match(entries[0].searchText, /Support/, 'the quick filter finds an item by the query it is new in')
  assert.match(entries[0].searchText, /Customer/)
  const tomorrow = getQueryEntries([found(1, day(8), ['Bugs'])], at + 24 * 3_600_000)
  assert.notEqual(entries[1].signature, tomorrow[0].signature, 'a dismissal lasts the day')
  assert.equal(entries[0].signature, entries[1].signature)
})

// The Tests page's own fixture: weekday runs of about 1,000 tests at 99.0–99.4%, with Oct 30 (a Friday) as today.
const healthAxis = createTestTimeAxis({ start: new Date(2026, 9, 1, 9).getTime(), end: new Date(2026, 9, 30, 9).getTime() })
const healthOptions = { staleDays: 2, fewerPercent: 80 }
const runOn = (day: number, passed: number, total = 1000) => ({ date: new Date(2026, 9, day, 6).toISOString(), passed, total, runId: day })
const usualRuns = [1, 2, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 19, 20, 21, 22, 23, 26, 27, 28, 29]
  .map((day, index) => runOn(day, [990, 992, 994, 991, 993][index % 5]))
const testAlert = (id: string, name: string, points: ReturnType<typeof runOn>[], stageName = '__all__') => ({
  pipeline: { id, name, stageName, orgName: 'org', projectName: 'Project', kind: 'build', definitionId: 1 },
  health: testPipelineHealth(points, healthAxis, healthOptions),
  axis: healthAxis,
})
const allTestAlerts = () => [
  testAlert('ok', 'Usual (OK)', [...usualRuns, runOn(30, 993)]),
  testAlert('below', 'Nightly (NI)', [...usualRuns, runOn(30, 975)], 'Regression'),
  testAlert('stale', 'Quiet (QU)', usualRuns.filter((run) => run.runId <= 26)),
  testAlert('fewer', 'Unit (UN)', [...usualRuns, runOn(30, 495, 500)]),
  testAlert('sharp', 'Web (WE)', [...usualRuns, runOn(30, 900)]),
]
const defaultAlertOn = { sharp: true, fewer: true, below: true, stale: false }

test('Test alerts lists the statuses Tests flags that the viewer chose, the most serious first', () => {
  const entries = getTestAlertEntries(allTestAlerts(), defaultAlertOn)
  assert.deepEqual(keys(entries), ['tests:sharp', 'tests:fewer', 'tests:below'], 'a usual pipeline is no alert, and a quiet one is off until chosen')
  assert.deepEqual(keys(getTestAlertEntries(allTestAlerts(), { ...defaultAlertOn, stale: true })), ['tests:sharp', 'tests:fewer', 'tests:below', 'tests:stale'])
  assert.deepEqual(keys(getTestAlertEntries(allTestAlerts(), { ...defaultAlertOn, sharp: false, below: false })), ['tests:fewer'])
  assert.deepEqual(getTestAlertEntries(allTestAlerts(), { sharp: false, fewer: false, below: false, stale: false }), [])
  assert.deepEqual(getTestAlertEntries([], defaultAlertOn), [])
  assert.match(entries[2].searchText, /NI/, 'the quick filter finds a pipeline by its short name')
  assert.match(entries[2].searchText, /Regression/, 'and by its stage')
  assert.match(entries[2].searchText, /Below usual/, 'and by its status')
})

test('a dismissed test alert comes back when the pipeline has a newer run or a different status', () => {
  const signature = (points: ReturnType<typeof runOn>[]) => getTestAlertEntries([testAlert('web', 'Web (WE)', points)], defaultAlertOn)[0].signature
  const sharp = signature([...usualRuns, runOn(30, 900)])
  assert.equal(sharp, 'sharp:30')
  assert.equal(signature([...usualRuns, runOn(30, 900)]), sharp, 'reading it again changes nothing')
  assert.notEqual(signature([...usualRuns, { ...runOn(30, 900), runId: 31 }]), sharp, 'a newer run replaces the earlier one')
  assert.notEqual(signature([...usualRuns, runOn(30, 975)]), sharp, 'a lesser drop on the same run is a different alert')
})

test('Test alerts says what is off about the latest run, and what is usual', () => {
  const details = (id: string) => getTestAlertDetails(allTestAlerts().find((alert) => alert.pipeline.id === id)!.health)
  assert.deepEqual(details('sharp'), ['90.0% passed · usually 99.0–99.4%', '100 failed of 1,000'])
  assert.deepEqual(details('fewer'), ['500 tests ran · usually about 1,000 (−50%)', '99.0% passed'])
  assert.equal(details('stale')[0], 'Last ran 4 working days ago')
})
