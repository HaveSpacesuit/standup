import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { PullRequestChecksSummary, WorkItemPullRequestSummary, WorkItemSummary } from '../src/ado/types.ts'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { getAssignmentRows, resolveViewer } = await server.ssrLoadModule('/src/features/standup/utils/myAssignments.ts')
const { formatStandupNotes, getStandupNotes, getStandupWindowStart } = await server.ssrLoadModule('/src/features/standup/utils/standupNotes.ts')

const me = { id: 'me-id', displayName: 'Ada Lovelace', uniqueName: 'ada@example.com' }
const viewer = resolveViewer(me, [{ id: me.id, displayName: 'Ada Lovelace', uniqueName: me.uniqueName }])
const members = [
  { id: me.id, displayName: 'Ada Lovelace', uniqueName: me.uniqueName },
  { id: 'grace-id', displayName: 'Hopper, Grace', uniqueName: 'grace@example.com' },
]
const qa = { displayName: 'Quinn Tester', uniqueName: 'quinn@example.com' }
const SPRINT = 'Sprint 5'
// A Wednesday afternoon, so the last working day is yesterday.
const NOW = new Date(2026, 4, 20, 15, 0).getTime()
const at = (day: number, hour: number) => new Date(2026, 4, day, hour).toISOString()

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

function pullRequest(id: number, overrides: Partial<WorkItemPullRequestSummary> = {}): WorkItemPullRequestSummary {
  return {
    id,
    title: `Pull request ${id}`,
    url: `https://dev.azure.com/org/project/_git/repo/pullrequest/${id}`,
    status: 'active',
    approvalCount: 0,
    reviewPolicy: { requiredApprovals: 1, state: 'pending' },
    checks: checks('passing'),
    ...overrides,
  }
}

function notesFor(items: WorkItemSummary[], detailsByItemId: Record<number, object> = {}, workItemAssignees = {}, now = NOW) {
  const rows = getAssignmentRows(items, viewer, { currentIterationName: SPRINT, workItemAssignees })
  return getStandupNotes({ rows, detailsByItemId, viewer, members, currentIterationName: SPRINT, now })
}

const sectionLines = (notes: { sections: { heading: string; lines: string[] }[] }, heading: string) =>
  notes.sections.find((section) => section.heading === heading)?.lines

test('yesterday is the last working day, so a weekend looks back to Friday', () => {
  const friday = new Date(2026, 4, 15).getTime()
  assert.equal(getStandupWindowStart(NOW).getTime(), new Date(2026, 4, 19).getTime())
  for (const day of [16, 17, 18]) {
    assert.equal(getStandupWindowStart(new Date(2026, 4, day, 9).getTime()).getTime(), friday, `May ${day}`)
  }

  assert.equal(notesFor([], {}, {}, NOW).since, 'yesterday')
  assert.equal(notesFor([], {}, {}, new Date(2026, 4, 18, 9).getTime()).since, new Date(2026, 4, 15).toLocaleDateString([], { weekday: 'long' }))
})

test('every section says nothing when there is nothing to say', () => {
  assert.equal(formatStandupNotes(notesFor([])), 'Yesterday\n- Nothing\n\nToday\n- Nothing\n\nWaiting on\n- Nothing\n\nBlockers\n- Nothing')
})

test('yesterday lists what changed since the last working day, oldest first, naming a teammate who made the change', () => {
  const notes = notesFor(
    [item({ id: 1 }), item({ id: 2 }), item({ id: 3 }), item({ id: 4 }), item({ id: 5, status: 'Done', state: 'Done' })],
    {
      1: { reason: 'Moved to Testing', changedAt: at(19, 16), changedBy: 'grace@example.com', idleDays: 1, agingLevel: 0 },
      2: { reason: 'Tags changed', changedAt: at(19, 10), changedBy: 'ada@example.com', idleDays: 1, agingLevel: 0 },
      3: { reason: 'Approved', changedAt: at(20, 9), changedBy: 'stranger@example.com', idleDays: 0, agingLevel: 0 },
      4: { reason: 'Updated', changedAt: at(18, 17), changedBy: 'ada@example.com', idleDays: 2, agingLevel: 0 },
      5: { reason: 'Reassigned', changedAt: at(19, 12), idleDays: 1, agingLevel: 0 },
    },
  )

  assert.deepEqual(sectionLines(notes, 'Yesterday'), [
    '- 2 Item 2 (Tags changed)',
    '- 5 Item 5 (Reassigned)',
    '- 1 Item 1 (Moved to Testing by Grace)',
    '- 3 Item 3 (Approved)',
  ])
})

test('a move to Done is listed only when the viewer made it, not when QA or anyone else did', () => {
  const change = (reason: string, hour: number, changedBy?: string) => ({
    reason,
    changedAt: at(19, hour),
    ...(changedBy ? { changedBy } : {}),
    idleDays: 1,
    agingLevel: 0,
  })
  const notes = notesFor(
    [
      item({ id: 1, status: 'Done', state: 'Done' }),
      item({ id: 2, status: 'Done', state: 'Done' }),
      item({ id: 3, status: 'Done', state: 'Closed' }),
      item({ id: 4, status: 'Done', state: 'Done' }),
      item({ id: 5, status: 'Done', state: 'Done' }),
      item({ id: 6 }),
    ],
    {
      1: change('Moved to Done', 9, 'quinn@example.com'),
      2: change('Moved to Done', 10, 'ADA@example.com'),
      3: change('Moved to Closed', 11, 'quinn@example.com'),
      4: change('Moved to Done', 12),
      5: change('Reassigned', 13, 'quinn@example.com'),
      6: change('Moved to Active', 14, 'grace@example.com'),
    },
  )

  assert.deepEqual(sectionLines(notes, 'Yesterday'), [
    '- 2 Item 2 (Moved to Done)',
    '- 5 Item 5 (Reassigned)',
    '- 6 Item 6 (Moved to Active by Grace)',
  ])
})

test('today lists what to do first for the items in the viewer’s hands, most urgent first', () => {
  const notes = notesFor([
    item({ id: 1 }),
    item({ id: 2, activePullRequests: [pullRequest(902, { checks: checks('failing') })] }),
    item({ id: 3, activePullRequests: [pullRequest(903, { checks: checks('pending') }), pullRequest(904, { checks: checks('failing') })] }),
    item({ id: 4, activePullRequests: [pullRequest(905, { reviewState: 'waiting-for-author' })] }),
    item({ id: 5, status: 'New', state: 'New' }),
  ])

  assert.deepEqual(sectionLines(notes, 'Today'), [
    '- 2 Item 2 (Fix failing check: build, PR 902)',
    '- 3 Item 3 (Fix failing check: build, PR 904)',
    '- 4 Item 4 (Respond to review feedback, PR 905)',
    '- 1 Item 1 (No pull request yet)',
  ])
})

test('waiting on names who each item waits on, and falls back to the step when nobody is named', () => {
  const notes = notesFor(
    [
      item({ id: 1, activePullRequests: [pullRequest(911)] }),
      item({ id: 2, activePullRequests: [pullRequest(912, { checks: checks('pending') })] }),
      item({ id: 3, status: 'Review', state: 'Available for testing', assignedTo: qa }),
      item({ id: 4, status: 'Review', state: 'Available for testing' }),
    ],
    {},
    { 3: { kind: 'team-member', label: 'Ada Lovelace' } },
  )

  assert.deepEqual(sectionLines(notes, 'Waiting on'), [
    '- 1 Item 1 (Reviewers: needs 1 more approval, PR 911)',
    '- 2 Item 2 (Pipeline: waiting on build, PR 912)',
    '- 4 Item 4 (Waiting for QA to pick it up)',
    '- 3 Item 3 (Quinn: in testing)',
  ])
})

test('an item whose pull requests were all opened since the last working day is not waiting on anyone yet', () => {
  const notes = notesFor([
    item({ id: 1, activePullRequests: [pullRequest(931, { recentActivityAt: at(19, 9) })] }),
    item({ id: 2, activePullRequests: [pullRequest(932, { recentActivityAt: at(18, 17) })] }),
    item({ id: 3, activePullRequests: [pullRequest(933, { recentActivityAt: at(15, 10) }), pullRequest(934, { recentActivityAt: at(20, 9) })] }),
    item({ id: 4, activePullRequests: [pullRequest(935, { recentActivityAt: at(20, 8), checks: checks('pending') })] }),
  ])

  assert.deepEqual(sectionLines(notes, 'Waiting on'), [
    '- 2 Item 2 (Reviewers: needs 1 more approval, PR 932)',
    '- 3 Item 3 (Reviewers: needs 1 more approval, PR 933; Reviewers: needs 1 more approval, PR 934)',
  ])
})

test('blocked items are blockers with their reason, and are not also waiting on others', () => {
  const notes = notesFor([
    item({ id: 1, status: 'Blocked', state: 'Active', tags: ['Blocked - waiting on IMS'] }),
    item({ id: 2, status: 'Blocked', state: 'Active' }),
  ])

  assert.deepEqual(sectionLines(notes, 'Blockers'), ['- 1 Item 1 (waiting on IMS)', '- 2 Item 2 (no reason given)'])
  assert.deepEqual(sectionLines(notes, 'Waiting on'), ['- Nothing'])
})

test('the notes read as plain text with a blank line between the sections', () => {
  const text = formatStandupNotes(notesFor(
    [item({ id: 1, activePullRequests: [pullRequest(921, { checks: checks('failing') })] }), item({ id: 2, status: 'Blocked', state: 'Active', tags: ['Blocked: IMS'] })],
    { 1: { reason: 'PR 921 linked', changedAt: at(19, 9), idleDays: 1, agingLevel: 0 } },
  ))

  assert.equal(text, [
    'Yesterday',
    '- 1 Item 1 (PR 921 linked)',
    '',
    'Today',
    '- 1 Item 1 (Fix failing check: build, PR 921)',
    '',
    'Waiting on',
    '- Nothing',
    '',
    'Blockers',
    '- 2 Item 2 (IMS)',
  ].join('\n'))
})
