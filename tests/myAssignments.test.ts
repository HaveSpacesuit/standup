import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { PullRequestChecksSummary, TeamIterationOption, TeamMember, WorkItemPullRequestSummary, WorkItemSummary } from '../src/ado/types.ts'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const {
  getAssignmentRows,
  getSprintEffortSegments,
  groupAssignments,
  isListedAssignment,
  matchesAssignmentFilter,
  resolveViewer,
} = await server.ssrLoadModule('/src/features/standup/utils/myAssignments.ts')
const { getAssignmentCardStep } = await server.ssrLoadModule('/src/features/standup/components/myAssignmentsDisplay.ts')

const me = { id: 'me-id', displayName: 'Ada Lovelace', uniqueName: 'ada@example.com' }
const viewer = resolveViewer(me, [])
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
  assert.equal(isListedAssignment(item({ id: 1 }), viewer, SPRINT), true)
  assert.equal(isListedAssignment(item({ id: 2, kind: 'pull-request' }), viewer, SPRINT), false)
  assert.equal(isListedAssignment(item({ id: 3, status: 'Done', state: 'Removed' }), viewer, SPRINT), false)
})

test('done items are limited to the current sprint, unless the current sprint is unknown', () => {
  const finished = item({ id: 1, status: 'Done', state: 'Done', sprintName: 'Sprint 4' })
  assert.equal(isListedAssignment(finished, viewer, SPRINT), false)
  assert.equal(isListedAssignment({ ...finished, sprintName: SPRINT }, viewer, SPRINT), true)
  assert.equal(isListedAssignment(finished, viewer, null), true)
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
  assert.deepEqual(groups.map((group: { key: string }) => group.key), ['move', 'progress', 'waiting', 'next', 'done'])
  assert.deepEqual(groups[0].rows.map((row: { item: WorkItemSummary }) => row.item.id), [2, 1])
  assert.deepEqual(groups[4].rows.map((row: { item: WorkItemSummary }) => row.item.id), [4, 3])
  assert.equal(groups[4].effort, 5)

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

test('sprint effort splits into done, in review and open for the current sprint only', () => {
  const segments = getSprintEffortSegments([
    item({ id: 1, status: 'Done', effort: 3 }),
    item({ id: 2, status: 'Review', effort: 2 }),
    item({ id: 3, status: 'Active', effort: 5 }),
    item({ id: 4, status: 'New', effort: 1 }),
    item({ id: 5, status: 'Active', effort: 8, sprintName: 'Sprint 6' }),
  ], SPRINT)
  assert.deepEqual(segments, { done: 3, review: 2, open: 6, total: 11 })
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
