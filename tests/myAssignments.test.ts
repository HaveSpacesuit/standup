import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { PullRequestChecksSummary, TeamIterationOption, TeamMember, WorkItemPullRequestSummary, WorkItemSummary } from '../src/ado/types.ts'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const {
  getAssignmentRows,
  getPendingMoves,
  getSprintEffortSegments,
  groupAssignments,
  isListedAssignment,
  matchesAssignmentFilter,
  resolveViewer,
  trackGroupPins,
} = await server.ssrLoadModule('/src/features/standup/utils/myAssignments.ts')
const { getAssignmentCardStep, getHandoffTrail } = await server.ssrLoadModule('/src/features/standup/components/myAssignmentsDisplay.ts')
const { getPreviousSprint } = await server.ssrLoadModule('/src/features/standup/utils/sprintLens.ts')
const { buildDoneItemsEverAssignedToMeWiql } = await server.ssrLoadModule('/src/ado/wiql.ts')
const { buildTeamMemberLookup } = await server.ssrLoadModule('/src/ado/assigneeResolver.ts')
const { AdoQueryEngine } = await server.ssrLoadModule('/src/ado/queryEngine.ts')

const me = { id: 'me-id', displayName: 'Ada Lovelace', uniqueName: 'ada@example.com' }
const viewer = resolveViewer(me, [])
/** A viewer on the team, whose Development row is named `rowLabel`. */
const viewerOf = (rowLabel: string) => resolveViewer(me, [{ id: me.id, displayName: rowLabel, uniqueName: me.uniqueName }])
const SPRINT = 'Sprint 5'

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

function pullRequest(overrides: Partial<WorkItemPullRequestSummary> = {}): WorkItemPullRequestSummary {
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

const options = { currentIterationName: SPRINT }
const moveGroupOf = (workItem: WorkItemSummary) => getAssignmentRows([workItem], viewer, options)[0]?.moveGroup

test('the viewer is matched by uniqueName or display name, and widened by the team member entry', () => {
  const members: TeamMember[] = [{ id: 'me-id', displayName: 'Ada L.', uniqueName: 'ada@example.com' }]
  const widened = resolveViewer(me, members)
  assert.equal(getAssignmentRows([item({ id: 1, assignedTo: { displayName: 'Ada L.' } })], widened, options).length, 1)
  assert.equal(getAssignmentRows([item({ id: 2, assignedTo: { displayName: 'ADA LOVELACE' } })], viewer, options).length, 1)
  assert.equal(getAssignmentRows([item({ id: 3, assignedTo: { displayName: 'Grace Hopper', uniqueName: 'grace@example.com' } })], widened, options).length, 0)
  assert.equal(getAssignmentRows([item({ id: 4, assignedTo: undefined })], widened, options).length, 0)
})

test('only work items assigned to the viewer are listed, never pull request cards or removed items', () => {
  assert.equal(isListedAssignment(item({ id: 1 }), viewer, options), true)
  assert.equal(isListedAssignment(item({ id: 2, kind: 'pull-request' }), viewer, options), false)
  assert.equal(isListedAssignment(item({ id: 3, status: 'Done', state: 'Removed' }), viewer, options), false)
})

test('done items are limited to the current sprint, unless the current sprint is unknown', () => {
  const finished = item({ id: 1, status: 'Done', state: 'Done', sprintName: 'Sprint 4' })
  assert.equal(isListedAssignment(finished, viewer, options), false)
  assert.equal(isListedAssignment({ ...finished, sprintName: SPRINT }, viewer, options), true)
  assert.equal(isListedAssignment(finished, viewer, { currentIterationName: null }), true)
})

test('the done window reaches back to the previous sprint, or hides done items altogether', () => {
  const teamIterations: TeamIterationOption[] = [
    { name: 'Sprint 3', path: 'P\\Sprint 3', timeFrame: 'past', finishDate: '2026-05-01' },
    { name: 'Sprint 4', path: 'P\\Sprint 4', timeFrame: 'past', finishDate: '2026-05-15' },
    { name: SPRINT, path: `P\\${SPRINT}`, timeFrame: 'current', finishDate: '2026-05-29' },
  ]
  const done = (id: number, sprintName: string) => item({ id, status: 'Done', state: 'Done', sprintName })
  const listed = (doneWindow: string, currentIterationName: string | null = SPRINT) => getAssignmentRows(
    [done(1, SPRINT), done(2, 'Sprint 4'), done(3, 'Sprint 3'), item({ id: 4 })],
    viewer,
    { currentIterationName, teamIterations, doneWindow },
  ).map((row: { item: WorkItemSummary }) => row.item.id)

  assert.deepEqual(listed('sprint'), [1, 4])
  assert.deepEqual(listed('two'), [1, 2, 4])
  assert.deepEqual(listed('none'), [4])
  assert.deepEqual(listed('two', null), [1, 2, 3, 4], 'with no current sprint nothing is cut off')
})

test('an item in the viewer’s Development row but assigned to someone else is handed off', () => {
  const asMember = viewerOf('Ada Lovelace')
  const qa = { displayName: 'Quinn Tester', uniqueName: 'quinn@example.com' }
  const inRow = (label: string) => ({ kind: 'team-member', label })
  const rows = getAssignmentRows([
    item({ id: 1, status: 'Review', state: 'Available for testing', assignedTo: qa }),
    item({ id: 2, status: 'Review', state: 'Available for testing', assignedTo: qa }),
    item({ id: 3, status: 'Active', state: 'Failed testing', assignedTo: qa }),
    item({ id: 4, status: 'Done', state: 'Done', assignedTo: qa }),
    item({ id: 5, status: 'Review', state: 'Available for testing', assignedTo: qa }),
    item({ id: 6, status: 'Review', state: 'Available for testing', assignedTo: undefined }),
  ], asMember, {
    ...options,
    workItemAssignees: {
      1: inRow('ada lovelace'),
      2: inRow('Grace Hopper'),
      3: inRow('Ada Lovelace'),
      4: inRow('Ada Lovelace'),
      5: { kind: 'unassigned', label: 'Unassigned' },
      6: { kind: 'history-unavailable', label: 'Ada Lovelace' },
    },
  })

  assert.deepEqual(rows.map((row: { item: WorkItemSummary }) => row.item.id), [1, 3, 4], 'a teammate’s row, and an item in nobody’s, are not the viewer’s')
  const byId = (id: number) => rows.find((row: { item: WorkItemSummary }) => row.item.id === id)
  assert.deepEqual([byId(1).handedOff, byId(1).moveGroup, byId(1).urgency], [true, 'handed', null])
  assert.deepEqual([byId(3).handedOff, byId(3).moveGroup], [false, 'move'], 'QA sent it back, so it is the viewer’s to fix')
  assert.deepEqual([byId(4).handedOff, byId(4).moveGroup], [false, 'done'], 'a finished item is done, not handed off')
  assert.deepEqual(getAssignmentRows([item({ id: 7, status: 'Review', state: 'Available for testing', assignedTo: qa })], viewer, {
    ...options,
    workItemAssignees: { 7: inRow('Ada Lovelace') },
  }), [], 'a viewer who is not on the team has no Development row')
})

test('an item the viewer still has is never handed off, even when a teammate’s row holds it', () => {
  const [row] = getAssignmentRows([item({ id: 1 })], viewerOf('Ada Lovelace'), { ...options, workItemAssignees: { 1: { kind: 'team-member', label: 'Grace Hopper' } } })
  assert.deepEqual([row.handedOff, row.moveGroup], [false, 'progress'])
})

test('an item is Your move when a pull request is failing, sent back, or ready, or QA sent it back', () => {
  assert.equal(moveGroupOf(item({ id: 1, activePullRequests: [pullRequest({ checks: checks('failing') })] })), 'move')
  assert.equal(moveGroupOf(item({ id: 2, activePullRequests: [pullRequest({ reviewState: 'waiting-for-author' })] })), 'move')
  assert.equal(moveGroupOf(item({ id: 3, activePullRequests: [pullRequest({ reviewState: 'rejected' })] })), 'move')
  assert.equal(moveGroupOf(item({ id: 4, activePullRequests: [pullRequest({ checks: checks('passing'), approvalCount: 1, reviewPolicy: { requiredApprovals: 1, state: 'passing' } })] })), 'move')
  assert.equal(moveGroupOf(item({ id: 5, state: 'Failed testing' })), 'move')
})

test('an item waits on others while its pull request is with reviewers or the pipeline, or QA has it', () => {
  assert.equal(moveGroupOf(item({ id: 1, activePullRequests: [pullRequest()] })), 'waiting')
  assert.equal(moveGroupOf(item({ id: 2, status: 'Review', state: 'Available for testing' })), 'waiting')
  assert.equal(moveGroupOf(item({ id: 3, status: 'Review', state: 'In Code Review', activePullRequests: [pullRequest()] })), 'waiting')
  assert.equal(moveGroupOf(item({ id: 4, status: 'Blocked', state: 'On hold' })), 'waiting')
})

test('an item in review with no open pull request is Your move, since only its developer can take the next step', () => {
  assert.equal(moveGroupOf(item({ id: 1, status: 'Review', state: 'In Code Review' })), 'move')
})

test('the remaining statuses map to progress, next and done', () => {
  assert.equal(moveGroupOf(item({ id: 1 })), 'progress')
  assert.equal(moveGroupOf(item({ id: 2, status: 'New', state: 'New' })), 'next')
  assert.equal(moveGroupOf(item({ id: 3, status: 'Done', state: 'Done' })), 'done')
})

test('rows count the linked pull requests the board does not list as open', () => {
  const [row] = getAssignmentRows([item({ id: 1, activePullRequests: [pullRequest()], linkedPullRequestIds: [900, 901, 902] })], viewer, options)
  assert.equal(row.openPullRequests.length, 1)
  assert.equal(row.otherPullRequestCount, 2)
})

test('a rolled over item names the sprint it came from', () => {
  const teamIterations: TeamIterationOption[] = [
    { name: 'Sprint 3', path: 'P\\Sprint 3', timeFrame: 'past', finishDate: '2026-05-01' },
    { name: 'Sprint 4', path: 'P\\Sprint 4', timeFrame: 'past', finishDate: '2026-05-15' },
    { name: SPRINT, path: `P\\${SPRINT}`, timeFrame: 'current', finishDate: '2026-05-29' },
  ]
  const rows = getAssignmentRows([item({ id: 1 }), item({ id: 2 })], viewer, { ...options, teamIterations, rolledOverItemIds: { 1: true } })
  assert.deepEqual(rows.map((row: { carriedOverFrom: string | null }) => row.carriedOverFrom), ['Sprint 4', null])
})

test('groups list every group in order, with the most urgent rows first and done newest first', () => {
  const rows = getAssignmentRows([
    item({ id: 1, activePullRequests: [pullRequest({ checks: checks('passing'), approvalCount: 1, reviewPolicy: { requiredApprovals: 1, state: 'passing' } })] }),
    item({ id: 2, activePullRequests: [pullRequest({ checks: checks('failing') })] }),
    item({ id: 3, status: 'Done', state: 'Done', recentActivityAt: '2026-06-01T10:00:00Z', effort: 3 }),
    item({ id: 4, status: 'Done', state: 'Done', recentActivityAt: '2026-06-03T10:00:00Z', effort: 2 }),
  ], viewer, options)

  const groups = groupAssignments(rows, 'move')
  assert.deepEqual(groups.map((group: { key: string }) => group.key), ['move', 'progress', 'waiting', 'next', 'handed', 'done'])
  assert.deepEqual(groups[0].rows.map((row: { item: WorkItemSummary }) => row.item.id), [2, 1])
  assert.deepEqual(groups[5].rows.map((row: { item: WorkItemSummary }) => row.item.id), [4, 3])
  assert.equal(groups[5].effort, 5)

  const byState = groupAssignments(rows, 'state')
  assert.deepEqual(byState.map((group: { key: string }) => group.key), ['Blocked', 'Active', 'Review', 'New', 'Done'])
  assert.deepEqual(byState[1].rows.map((row: { item: WorkItemSummary }) => row.item.id), [2, 1])
})

test('the quick filter needs every term to match the id, title, state or a tag', () => {
  const tagged = item({ id: 1234, title: 'Fix the grid', state: 'In Progress', tags: ['Regression'] })
  assert.equal(matchesAssignmentFilter(tagged, ''), true)
  assert.equal(matchesAssignmentFilter(tagged, '1234 grid'), true)
  assert.equal(matchesAssignmentFilter(tagged, 'regression progress'), true)
  assert.equal(matchesAssignmentFilter(tagged, 'grid blocked'), false)
})

test('sprint effort splits into done, in review, with QA and open for the current sprint only', () => {
  const asMember = viewerOf('Ada Lovelace')
  const qa = { displayName: 'Quinn Tester', uniqueName: 'quinn@example.com' }
  const rows = getAssignmentRows([
    item({ id: 1, status: 'Done', effort: 3 }),
    item({ id: 2, status: 'Review', effort: 2 }),
    item({ id: 3, status: 'Active', effort: 5 }),
    item({ id: 4, status: 'New', effort: 1 }),
    item({ id: 5, status: 'Active', effort: 8, sprintName: 'Sprint 6' }),
    item({ id: 6, status: 'Review', state: 'Available for testing', effort: 4, assignedTo: qa }),
    item({ id: 7, status: 'Review', state: 'Available for testing', effort: 13, assignedTo: qa, sprintName: 'Sprint 6' }),
  ], asMember, {
    ...options,
    workItemAssignees: { 6: { kind: 'team-member', label: 'Ada Lovelace' }, 7: { kind: 'team-member', label: 'Ada Lovelace' } },
  })
  assert.deepEqual(getSprintEffortSegments(rows, SPRINT), { done: 3, review: 2, withQa: 4, open: 6, total: 15 })
})

test('a handed-off item keeps its blocker or names who has it, and its trail follows the item to Done', () => {
  const asMember = viewerOf('Ada Lovelace')
  const qa = { displayName: 'Quinn Tester', uniqueName: 'quinn@example.com' }
  const handed = (overrides: Partial<WorkItemSummary> & { id: number }) => getAssignmentRows(
    [item({ assignedTo: qa, status: 'Review', state: 'Available for testing', ...overrides })],
    asMember,
    { ...options, workItemAssignees: { [overrides.id]: { kind: 'team-member', label: 'Ada Lovelace' } } },
  )[0]
  const step = (row: unknown) => getAssignmentCardStep(row, SPRINT)
  const stages = (row: unknown) => getHandoffTrail(row)?.map((stage: { label: string; state: string }) => `${stage.label} (${stage.state})`)

  const testing = handed({ id: 1 })
  assert.equal(step(testing)?.text, 'In testing')
  assert.equal(step(testing)?.tone, 'neutral')
  assert.deepEqual(stages(testing), ['Developed (done)', 'Merged (done)', 'Testing (current)', 'Done (todo)'])

  const waitingForBuild = handed({ id: 2, state: 'Ready to build' })
  assert.equal(step(waitingForBuild)?.text, 'Waiting for the next build')
  assert.deepEqual(stages(waitingForBuild), ['Developed (done)', 'Merged (done)', 'Testing (todo)', 'Done (todo)'])

  const stillMerging = handed({ id: 3, status: 'Active', state: 'Active', activePullRequests: [pullRequest()] })
  assert.equal(step(stillMerging)?.text, 'Handed off')
  assert.deepEqual(stages(stillMerging), ['Developed (done)', 'Merged (current)', 'Testing (todo)', 'Done (todo)'])

  const blocked = handed({ id: 4, status: 'Blocked', state: 'On hold' })
  assert.equal(step(blocked)?.tone, 'critical')
  assert.deepEqual(step(blocked)?.owner, { kind: 'person', identity: qa })
  assert.equal(getHandoffTrail(getAssignmentRows([item({ id: 5 })], viewer, options)[0]), null, 'only handed-off rows have a trail')
})

test('the card step names QA, a planned sprint, and a missing pull request without guessing it was merged', () => {
  const step = (workItem: WorkItemSummary) => getAssignmentCardStep(getAssignmentRows([workItem], viewer, options)[0], SPRINT)
  assert.equal(step(item({ id: 1, status: 'Review', state: 'Available for testing' }))?.text, 'Waiting for QA to pick it up')
  assert.equal(step(item({ id: 2, status: 'New', state: 'New', sprintName: 'Sprint 6' }))?.text, 'Planned for Sprint 6')
  assert.equal(step(item({ id: 3, status: 'New', state: 'New' }))?.text, 'Not started')
  assert.equal(step(item({ id: 4 }))?.text, 'No pull request yet')
  assert.equal(step(item({ id: 5, linkedPullRequestIds: [7] }))?.text, 'No open pull request · 1 linked')
  assert.equal(step(item({ id: 6, status: 'Review', state: 'In Code Review' }))?.tone, 'attention')
  assert.equal(step(item({ id: 7, status: 'Done', state: 'Done' })), null)
  assert.equal(step(item({ id: 8, activePullRequests: [pullRequest()] })), null)
})

test('an item whose only pull request is an unpublished draft is not told to open one, nor taken to be merged', () => {
  const asMember = viewerOf('Ada Lovelace')
  const qa = { displayName: 'Quinn Tester', uniqueName: 'quinn@example.com' }
  const [mine] = getAssignmentRows([item({ id: 1 })], viewer, options)
  assert.equal(getAssignmentCardStep({ ...mine, draftPullRequestCount: 1 }, SPRINT), null)

  const [handed] = getAssignmentRows(
    [item({ id: 2, assignedTo: qa, status: 'Review', state: 'Available for testing' })],
    asMember,
    { ...options, workItemAssignees: { 2: { kind: 'team-member', label: 'Ada Lovelace' } } },
  )
  const [handedActive] = getAssignmentRows(
    [item({ id: 3, assignedTo: qa, status: 'Active', state: 'Active' })],
    asMember,
    { ...options, workItemAssignees: { 3: { kind: 'team-member', label: 'Ada Lovelace' } } },
  )
  const merged = (row: unknown) => getHandoffTrail(row)?.find((stage: { key: string }) => stage.key === 'merged')?.state
  assert.equal(merged(handedActive), 'done')
  assert.equal(merged({ ...handedActive, draftPullRequestCount: 1 }), 'current')
  assert.equal(merged({ ...handed, draftPullRequestCount: 1 }), 'done', 'an item already in testing was merged')
})

test('an edited row stays in its group until the next refresh, and its pending move names where it goes', () => {
  const rowsOf = (...items: WorkItemSummary[]) => getAssignmentRows(items, viewer, options)
  const active = [item({ id: 1 }), item({ id: 2 })]
  const inReview = [item({ id: 1, status: 'Review', state: 'In Code Review' }), item({ id: 2 })]
  const idsIn = (groups: Array<{ key: string; rows: Array<{ item: WorkItemSummary }> }>, key: string) =>
    groups.find((group) => group.key === key)?.rows.map((row) => row.item.id).sort()

  let tracked = trackGroupPins(null, rowsOf(...active), 'state', 100, false)
  assert.equal(tracked.pins.size, 0)
  assert.equal(trackGroupPins(tracked, rowsOf(...active), 'state', 100, false), tracked, 'nothing changed')

  tracked = trackGroupPins(tracked, rowsOf(...inReview), 'state', 100, false)
  assert.deepEqual([...tracked.pins], [[1, 'Active']])
  assert.deepEqual([...getPendingMoves(tracked)], [[1, 'Review']])
  const held = groupAssignments(rowsOf(...inReview), 'state', tracked.pins)
  assert.deepEqual(idsIn(held, 'Active'), [1, 2])
  assert.deepEqual(idsIn(held, 'Review'), [])
  assert.deepEqual(idsIn(groupAssignments(rowsOf(...inReview), 'state'), 'Review'), [1], 'without the pin it moves')

  const undone = trackGroupPins(tracked, rowsOf(...active), 'state', 100, false)
  assert.equal(undone.pins.size, 0, 'moving back ends the pin')
  assert.equal(trackGroupPins(tracked, rowsOf(item({ id: 2 })), 'state', 100, false).pins.size, 0, 'a row that leaves the list ends it too')
  assert.equal(trackGroupPins(tracked, rowsOf(...inReview), 'move', 100, false).pins.size, 0, 'a new grouping')
  assert.equal(trackGroupPins(tracked, rowsOf(...inReview), 'state', 101, false).pins.size, 0, 'a refresh')
})

test('rows that arrive with a refresh are placed where the data puts them, not pinned', () => {
  const rowsOf = (...items: WorkItemSummary[]) => getAssignmentRows(items, viewer, options)
  const before = trackGroupPins(null, rowsOf(item({ id: 1 })), 'state', 100, false)
  const loading = trackGroupPins(before, rowsOf(item({ id: 1, status: 'Review', state: 'In Code Review' })), 'state', 100, true)
  assert.equal(loading.pins.size, 0)
  const loaded = trackGroupPins(loading, rowsOf(item({ id: 1, status: 'Review', state: 'In Code Review' })), 'state', 101, false)
  assert.equal(loaded.pins.size, 0)
  assert.equal(loaded.groups.get(1), 'Review')
})

test('the previous sprint is the latest past sprint, never the current one', () => {
  const teamIterations: TeamIterationOption[] = [
    { name: 'Sprint 3', path: 'P\\Sprint 3', timeFrame: 'past', finishDate: '2026-05-01' },
    { name: 'Sprint 4', path: 'P\\Sprint 4', timeFrame: 'past', finishDate: '2026-05-15' },
    { name: SPRINT, path: `P\\${SPRINT}`, timeFrame: 'past', finishDate: '2026-05-29' },
    { name: 'Sprint 6', path: 'P\\Sprint 6', timeFrame: 'future', finishDate: '2026-06-12' },
  ]
  assert.equal(getPreviousSprint(teamIterations, SPRINT)?.path, 'P\\Sprint 4')
  assert.equal(getPreviousSprint(teamIterations, null)?.path, `P\\${SPRINT}`)
  assert.equal(getPreviousSprint([], SPRINT), null)
  assert.equal(getPreviousSprint(undefined, SPRINT), null)
})

test('the finished-items query names the sprints, the viewer and each type’s completed states', () => {
  const metadata = {
    states: [],
    workItemTypes: [],
    statesByType: {
      bug: [{ name: 'Active', category: 'InProgress' }, { name: 'Closed', category: 'Completed' }, { name: 'Removed', category: 'Removed' }],
      task: [{ name: 'Done', category: 'Completed' }, { name: 'Won\'t do', category: 'Completed' }],
      epic: [{ name: 'New', category: 'Proposed' }],
    },
  }
  const query = buildDoneItemsEverAssignedToMeWiql("O'Project", 'Area\\Team', ['P\\Sprint 4', 'P\\Sprint 3'], metadata)
  assert.match(query, /\[System\.TeamProject\] = 'O''Project'/)
  assert.match(query, /\[System\.AreaPath\] UNDER 'Area\\Team'/)
  assert.match(query, /\[System\.IterationPath\] IN \('P\\Sprint 4', 'P\\Sprint 3'\)/)
  assert.match(query, /\[System\.AssignedTo\] EVER @Me/)
  assert.match(query, /\(\[System\.WorkItemType\] = 'bug' AND \[System\.State\] IN \('Closed'\)\) OR \(\[System\.WorkItemType\] = 'task' AND \[System\.State\] IN \('Done', 'Won''t do'\)\)/)
  assert.doesNotMatch(query, /epic|Removed/)
  assert.throws(() => buildDoneItemsEverAssignedToMeWiql('P', 'A', [], metadata), /at least one sprint/)
  assert.throws(() => buildDoneItemsEverAssignedToMeWiql('P', 'A', ['P\\Sprint 4'], { ...metadata, statesByType: {} }), /state metadata is unavailable/)
})

test('the team member lookup maps both of a member’s names to the display name that names their row', () => {
  const lookup = buildTeamMemberLookup([
    { id: '1', displayName: 'Ada Lovelace', uniqueName: 'Ada@Example.com' },
    { id: '2', displayName: 'Grace Hopper' },
  ])
  assert.deepEqual(lookup, { 'ada@example.com': 'Ada Lovelace', 'ada lovelace': 'Ada Lovelace', 'grace hopper': 'Grace Hopper' })
})

test('finished items are queried only when asked for, then cached until a refresh of that team', async (t) => {
  const queries: string[] = []
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/_apis/wit/wiql')) {
      queries.push(JSON.parse(String(init?.body)).query)
      return Response.json({ workItems: [] })
    }
    if (url.pathname.endsWith('/_apis/wit/workitemtypes')) {
      return Response.json({ value: [{ name: 'Task', states: [{ name: 'Done', category: 'Completed' }] }] })
    }
    return Response.json({ value: [] })
  })
  const engine = new AdoQueryEngine('')
  const team = { id: 'team', orgName: 'example-org', projectName: 'example-project', areaPath: 'example-project\\Area' }
  const other = { ...team, id: 'other' }

  assert.equal(queries.length, 0, 'nothing is queried until the viewer asks')
  assert.deepEqual(await engine.getDoneItemsEverAssignedToMe(team, ['P\\Sprint 4']), [])
  await engine.getDoneItemsEverAssignedToMe(team, ['p\\sprint 4'])
  assert.equal(queries.length, 1, 'the same sprint is read once, however its path is cased')
  assert.match(queries[0], /EVER @Me/)

  await engine.getDoneItemsEverAssignedToMe(team, ['P\\Sprint 3'])
  await engine.getDoneItemsEverAssignedToMe(other, ['P\\Sprint 4'])
  assert.equal(queries.length, 3)

  engine.clearDevelopmentDataCache(team.id)
  await engine.getDoneItemsEverAssignedToMe(other, ['P\\Sprint 4'])
  assert.equal(queries.length, 3, 'refreshing one team keeps another team’s entries')
  await engine.getDoneItemsEverAssignedToMe(team, ['P\\Sprint 4'])
  assert.equal(queries.length, 4)

  engine.clearDevelopmentDataCache()
  await engine.getDoneItemsEverAssignedToMe(other, ['P\\Sprint 4'])
  assert.equal(queries.length, 5)
})
