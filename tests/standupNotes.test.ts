import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { PullRequestChecksSummary, WorkItemPullRequestSummary, WorkItemSummary } from '../src/ado/types.ts'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { getAssignmentRows, resolveViewer } = await server.ssrLoadModule('/src/features/standup/utils/myAssignments.ts')
const { formatStandupEntry, formatStandupNotes, getStandupNotes, getStandupWindowStart } = await server.ssrLoadModule('/src/features/standup/utils/standupNotes.ts')
const { countSectionEntries, getSectionLead, getSectionTone } = await server.ssrLoadModule('/src/features/standup/components/standupNotesDisplay.ts')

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

function notesFor(items: WorkItemSummary[], detailsByItemId: Record<number, object> = {}, workItemAssignees = {}, now = NOW, extra: object = {}) {
  const rows = getAssignmentRows(items, viewer, { currentIterationName: SPRINT, workItemAssignees })
  return getStandupNotes({ rows, detailsByItemId, viewer, members, currentIterationName: SPRINT, now, ...extra })
}

// The item's own latest change, as the history highlights name it apart from any later PR vote.
const itemChange = (reason: string, changedAt: string, changedBy?: string) => ({
  itemReason: reason,
  itemChangedAt: changedAt,
  ...(changedBy ? { itemChangedBy: changedBy } : {}),
  idleDays: 1,
  agingLevel: 0,
})

// What the inbox knows of a pull request the notes read: its ID and what its author did.
const inboxPullRequest = (id: number, authorActivity?: { publishedAt?: string; pushedAt?: string }) => ({ id, ...(authorActivity ? { authorActivity } : {}) })
const completedPullRequest = (id: number, closedAt: string, closedBy?: object) => ({ id, title: `Completed ${id}`, closedAt, ...(closedBy ? { closedBy } : {}) })

type Notes = { sections: { heading: string; groups: { key: string; label: string; entries: object[] }[] }[] }

const groupsOf = (notes: Notes, heading: string) => notes.sections.find((section) => section.heading === heading)?.groups ?? []
const sectionLines = (notes: Notes, heading: string) => groupsOf(notes, heading).flatMap((group) => group.entries.map(formatStandupEntry))
// Each group as its sub-label and the lines under it.
const groupedLines = (notes: Notes, heading: string) => groupsOf(notes, heading).map((group) => [group.label, ...group.entries.map(formatStandupEntry)])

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
      1: itemChange('Moved to Testing', at(19, 16), 'grace@example.com'),
      2: itemChange('Tags changed', at(19, 10), 'ada@example.com'),
      3: itemChange('Approved', at(20, 9), 'stranger@example.com'),
      4: itemChange('Updated', at(18, 17), 'ada@example.com'),
      5: itemChange('Updated', at(19, 12)),
    },
  )

  assert.deepEqual(sectionLines(notes, 'Yesterday'), [
    '- 2 Item 2 (Tags changed)',
    '- 5 Item 5 (Updated)',
    '- 1 Item 1 (Moved to Testing by Grace)',
    '- 3 Item 3 (Approved)',
  ])
})

test('a move to Done is listed only when the viewer made it, not when QA or anyone else did', () => {
  const change = (reason: string, hour: number, changedBy?: string) => itemChange(reason, at(19, hour), changedBy)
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
      5: change('Tags changed', 13, 'quinn@example.com'),
      6: change('Moved to Active', 14, 'grace@example.com'),
    },
  )

  assert.deepEqual(sectionLines(notes, 'Yesterday'), [
    '- 2 Item 2 (Moved to Done)',
    '- 5 Item 5 (Tags changed)',
    '- 6 Item 6 (Moved to Active by Grace)',
  ])
})

test('an assignment is listed only when the viewer handed the item on, not when it was given to them or a tester took it', () => {
  const change = (reason: string, hour: number, changedBy?: string) => itemChange(reason, at(19, hour), changedBy)
  const handedOff = { status: 'Review', state: 'Available for testing', assignedTo: qa } as const
  const inMyRow = { kind: 'team-member', label: 'Ada Lovelace' }
  const notes = notesFor(
    [item({ id: 1 }), item({ id: 2 }), item({ id: 3 }), item({ id: 4, ...handedOff }), item({ id: 5, ...handedOff })],
    {
      1: change('Assigned', 9, 'ada@example.com'),
      2: change('Reassigned', 10, 'grace@example.com'),
      3: change('Assigned', 11),
      4: change('Reassigned', 12, 'ada@example.com'),
      5: change('Reassigned', 13, 'quinn@example.com'),
    },
    { 4: inMyRow, 5: inMyRow },
  )

  assert.deepEqual(sectionLines(notes, 'Yesterday'), ['- 4 Item 4 (Reassigned)'])
})

test('today also lists items given to the viewer since the last working day that are not started, except those planned for a later sprint', () => {
  const change = (reason: string, day: number, hour: number) => itemChange(reason, at(day, hour), 'grace@example.com')
  const notStarted = { status: 'New', state: 'New' } as const
  const notes = notesFor(
    [
      item({ id: 1, ...notStarted }),
      item({ id: 2, ...notStarted }),
      item({ id: 3, ...notStarted }),
      item({ id: 4, ...notStarted, sprintName: 'Sprint 6' }),
      item({ id: 5, ...notStarted }),
      item({ id: 6, ...notStarted }),
      item({ id: 7 }),
    ],
    {
      1: change('Assigned', 19, 9),
      2: change('Assigned', 15, 9),
      4: change('Assigned', 19, 10),
      5: change('Reassigned', 20, 8),
      6: change('Tags changed', 19, 11),
    },
  )

  assert.deepEqual(sectionLines(notes, 'Today'), [
    '- 7 Item 7 (No pull request yet)',
    '- 1 Item 1 (Not started)',
    '- 5 Item 5 (Not started)',
  ])
  assert.deepEqual(sectionLines(notes, 'Yesterday'), ['- 6 Item 6 (Tags changed by Grace)'])
})

test('a reviewer’s vote on the viewer’s pull request is not listed, and does not hide the item’s own earlier change', () => {
  const vote = { reason: 'PR 55 approved', changedAt: at(20, 9), changedBy: 'grace@example.com' }
  const notes = notesFor(
    [item({ id: 1 }), item({ id: 2 }), item({ id: 3 })],
    {
      1: { ...itemChange('Moved to In Code Review', at(19, 11), 'ada@example.com'), ...vote, idleDays: 0 },
      2: { ...vote, idleDays: 0, agingLevel: 0 },
      3: { ...itemChange('Moved to In Code Review', at(15, 11)), ...vote },
    },
  )

  assert.deepEqual(sectionLines(notes, 'Yesterday'), ['- 1 Item 1 (Moved to In Code Review)'])
})

test('yesterday announces the pull requests the viewer published, pushed to, or completed, beside the item’s own change', () => {
  const notes = notesFor(
    [
      item({ id: 1, linkedPullRequestIds: [801] }),
      item({ id: 2 }),
      item({ id: 3, status: 'Done', state: 'Done', linkedPullRequestIds: [803] }),
      item({ id: 4 }),
    ],
    { 2: itemChange('Moved to In Code Review', at(19, 8), 'ada@example.com') },
    {},
    NOW,
    {
      pullRequestsByItemId: new Map([
        [1, [inboxPullRequest(801, { publishedAt: at(19, 9) })]],
        [2, [inboxPullRequest(802, { publishedAt: at(15, 9), pushedAt: at(20, 8) })]],
        [4, [inboxPullRequest(804, { publishedAt: at(15, 9), pushedAt: at(18, 9) })]],
      ]),
      completedPullRequests: [completedPullRequest(803, at(19, 14), me)],
    },
  )

  assert.deepEqual(sectionLines(notes, 'Yesterday'), [
    '- 3 Item 3 (Completed PR 803)',
    '- 1 Item 1 (Published PR 801)',
    '- 2 Item 2 (Moved to In Code Review; Pushed to PR 802)',
  ])
})

test('publishing a pull request replaces the item’s "PR linked" change for that pull request only', () => {
  const notes = notesFor(
    [item({ id: 1, linkedPullRequestIds: [821] }), item({ id: 2, linkedPullRequestIds: [822] })],
    {
      1: itemChange('PR 821 linked', at(19, 9), 'ada@example.com'),
      2: itemChange('PR 822 linked', at(19, 10), 'ada@example.com'),
    },
    {},
    NOW,
    { pullRequestsByItemId: new Map([[1, [inboxPullRequest(821, { publishedAt: at(19, 9) })]], [2, [inboxPullRequest(823, { publishedAt: at(19, 9) })]]]) },
  )

  assert.deepEqual(sectionLines(notes, 'Yesterday'), ['- 1 Item 1 (Published PR 821)', '- 2 Item 2 (Published PR 823; PR 822 linked)'])
})

test('a completed pull request is listed unless another team member completed it, and one no item links to gets its own line', () => {
  const notes = notesFor(
    [item({ id: 1, linkedPullRequestIds: [811] })],
    {},
    {},
    NOW,
    {
      completedPullRequests: [
        completedPullRequest(811, at(19, 9), members[1]),
        completedPullRequest(812, at(19, 10), { displayName: 'Build Service', uniqueName: 'build@service' }),
        completedPullRequest(813, at(19, 11)),
        completedPullRequest(814, at(15, 11), me),
      ],
    },
  )

  assert.deepEqual(sectionLines(notes, 'Yesterday'), ['- Completed 812 (Completed PR 812)', '- Completed 813 (Completed PR 813)'])
})

test('today leaves out an item whose pull request was published since the last working day, unless something needs fixing', () => {
  const ready = { checks: checks('passing'), approvalCount: 1, reviewPolicy: { requiredApprovals: 1, state: 'passing' } }
  const notes = notesFor(
    [
      item({ id: 1, activePullRequests: [pullRequest(951, ready)] }),
      item({ id: 2, activePullRequests: [pullRequest(952, ready)] }),
      item({ id: 3, activePullRequests: [pullRequest(953, { checks: checks('failing') })] }),
      item({ id: 4, activePullRequests: [pullRequest(954, ready)] }),
    ],
    {},
    {},
    NOW,
    {
      pullRequestsByItemId: new Map([
        [1, [inboxPullRequest(951, { publishedAt: at(19, 10) })]],
        [2, [inboxPullRequest(952, { publishedAt: at(15, 10) })]],
        [3, [inboxPullRequest(953, { publishedAt: at(19, 11) })]],
      ]),
    },
  )

  assert.deepEqual(sectionLines(notes, 'Yesterday'), ['- 1 Item 1 (Published PR 951)', '- 3 Item 3 (Published PR 953)'])
  assert.deepEqual(sectionLines(notes, 'Today'), [
    '- 3 Item 3 (Fix failing check: build, PR 953)',
    '- 2 Item 2 (Ready to complete, PR 952)',
    '- 4 Item 4 (Ready to complete, PR 954)',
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

test('waiting on names who each item waits on, falls back to the step when nobody is named, and leaves out items only waiting for QA to pick them up', () => {
  const notes = notesFor(
    [
      item({ id: 1, activePullRequests: [pullRequest(911)] }),
      item({ id: 2, activePullRequests: [pullRequest(912, { checks: checks('pending') })] }),
      item({ id: 3, status: 'Review', state: 'Available for testing', assignedTo: qa }),
      item({ id: 4, status: 'Review', state: 'Available for testing' }),
      item({ id: 5, status: 'Review', state: 'Ready to build' }),
      item({ id: 6, activePullRequests: [pullRequest(913, { checks: undefined })] }),
      item({ id: 7, status: 'Review', state: 'Available for testing', activePullRequests: [pullRequest(914)] }),
    ],
    {},
    { 3: { kind: 'team-member', label: 'Ada Lovelace' } },
  )

  assert.deepEqual(sectionLines(notes, 'Waiting on'), [
    '- 1 Item 1 (Needs 1 more approval, PR 911)',
    '- 7 Item 7 (Needs 1 more approval, PR 914)',
    '- 2 Item 2 (Waiting on build, PR 912)',
    '- 3 Item 3 (In testing)',
    '- 6 Item 6 (Checks unavailable, PR 913)',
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
    '- 2 Item 2 (Needs 1 more approval, PR 932)',
    '- 3 Item 3 (Needs 1 more approval, PR 933; Needs 1 more approval, PR 934)',
  ])
})

test('blocked items are blockers with their reason, and are not also waiting on others', () => {
  const notes = notesFor([
    item({ id: 1, status: 'Blocked', state: 'Active', tags: ['Blocked - waiting on IMS'] }),
    item({ id: 2, status: 'Blocked', state: 'Active' }),
  ])

  assert.deepEqual(sectionLines(notes, 'Blockers'), ['- 1 Item 1 (waiting on IMS)', '- 2 Item 2 (no reason given)'])
  assert.deepEqual(sectionLines(notes, 'Waiting on'), [])
})

test('the notes read as plain text with a blank line between the sections and a sub-label over each group', () => {
  const text = formatStandupNotes(notesFor(
    [item({ id: 1, activePullRequests: [pullRequest(921, { checks: checks('failing') })] }), item({ id: 2, status: 'Blocked', state: 'Active', tags: ['Blocked: IMS'] })],
    { 1: itemChange('PR 921 linked', at(19, 9)) },
  ))

  assert.equal(text, [
    'Yesterday',
    'Other updates:',
    '- 1 Item 1 (PR 921 linked)',
    '',
    'Today',
    'Fix first:',
    '- 1 Item 1 (Fix failing check: build, PR 921)',
    '',
    'Waiting on',
    '- Nothing',
    '',
    'Blockers',
    '- 2 Item 2 (IMS)',
  ].join('\n'))
})

test('yesterday groups the items by what was done: finishing outranks publishing, which outranks pushing', () => {
  const notes = notesFor(
    [
      item({ id: 1 }),
      item({ id: 2, status: 'Done', state: 'Done' }),
      item({ id: 3 }),
      item({ id: 4 }),
      item({ id: 5, linkedPullRequestIds: [805] }),
    ],
    {
      1: itemChange('Moved to In Code Review', at(19, 8), 'ada@example.com'),
      2: itemChange('Moved to Done', at(19, 10), 'ada@example.com'),
      4: itemChange('Tags changed', at(19, 11), 'ada@example.com'),
    },
    {},
    NOW,
    {
      pullRequestsByItemId: new Map([
        [1, [inboxPullRequest(801, { publishedAt: at(19, 9) })]],
        [3, [inboxPullRequest(803, { pushedAt: at(20, 8) })]],
        [5, [inboxPullRequest(805, { publishedAt: at(19, 9) })]],
      ]),
      completedPullRequests: [completedPullRequest(805, at(19, 14), me), completedPullRequest(899, at(19, 12), me)],
    },
  )

  assert.deepEqual(groupedLines(notes, 'Yesterday'), [
    ['Completed', '- 2 Item 2 (Moved to Done)', '- Completed 899 (Completed PR 899)', '- 5 Item 5 (Published PR 805; Completed PR 805)'],
    ['Published PRs', '- 1 Item 1 (Moved to In Code Review; Published PR 801)'],
    ['Pushed changes', '- 3 Item 3 (Pushed to PR 803)'],
    ['Other updates', '- 4 Item 4 (Tags changed)'],
  ])
  const [, published] = groupsOf(notes, 'Yesterday')
  assert.deepEqual((published.entries[0] as { parts: { kind: string }[][] }).parts.flat().map((chip) => chip.kind), ['state', 'pr'])
})

test('today groups the items into what to fix first, what to wrap up, and what to start', () => {
  const ready = { checks: checks('passing'), approvalCount: 1, reviewPolicy: { requiredApprovals: 1, state: 'passing' } }
  const notes = notesFor(
    [
      item({ id: 1, activePullRequests: [pullRequest(901, { checks: checks('failing') })] }),
      item({ id: 2, activePullRequests: [pullRequest(902, { reviewState: 'waiting-for-author' })] }),
      item({ id: 3 }),
      item({ id: 4, activePullRequests: [pullRequest(904, ready)] }),
      item({ id: 5, status: 'New', state: 'New' }),
    ],
    { 5: itemChange('Assigned', at(19, 9), 'grace@example.com') },
  )

  const idsByGroup = groupsOf(notes, 'Today').map((group) => [group.label, group.entries.map((entry) => (entry as { id: number }).id).sort()])
  assert.deepEqual(idsByGroup, [['Fix first', [1, 2]], ['Wrap up', [3, 4]], ['Start', [5]]])
})

test('waiting on groups the items by owner, listing an item under each owner with only what that owner holds up', () => {
  const notes = notesFor(
    [
      item({ id: 1, activePullRequests: [pullRequest(941, { checks: checks('pending') }), pullRequest(942)] }),
      item({ id: 3, status: 'Review', state: 'Available for testing', assignedTo: qa }),
    ],
    {},
    { 3: { kind: 'team-member', label: 'Ada Lovelace' } },
  )

  assert.deepEqual(groupedLines(notes, 'Waiting on'), [
    ['Reviewers', '- 1 Item 1 (Needs 1 more approval, PR 942)'],
    ['Pipeline', '- 1 Item 1 (Waiting on build, PR 941)'],
    ['Quinn', '- 3 Item 3 (In testing)'],
  ])
  const keys = groupsOf(notes, 'Waiting on').flatMap((group) => group.entries.map((entry) => (entry as { key: string }).key))
  assert.equal(new Set(keys).size, keys.length)
})

test('entries left out of the copy are dropped from its text, and a section left empty reads as nothing', () => {
  const notes = notesFor([
    item({ id: 1 }),
    item({ id: 2, activePullRequests: [pullRequest(961, { checks: checks('failing') })] }),
    item({ id: 3, status: 'Blocked', state: 'Active', tags: ['Blocked: IMS'] }),
  ])
  const keyOf = (heading: string, id: number) =>
    groupsOf(notes, heading).flatMap((group) => group.entries as { key: string; id: number }[]).find((entry) => entry.id === id)?.key

  const text = formatStandupNotes(notes, new Set([keyOf('Today', 1), keyOf('Blockers', 3)]))

  assert.equal(text, [
    'Yesterday',
    '- Nothing',
    '',
    'Today',
    'Fix first:',
    '- 2 Item 2 (Fix failing check: build, PR 961)',
    '',
    'Waiting on',
    '- Nothing',
    '',
    'Blockers',
    '- Nothing',
  ].join('\n'))
})

test('each section sums up what the copy will include, and blockers read as clear once none are left', () => {
  const notes = notesFor([
    item({ id: 1 }),
    item({ id: 2, activePullRequests: [pullRequest(961, { checks: checks('failing') })] }),
    item({ id: 3, status: 'Blocked', state: 'Active', tags: ['Blocked: IMS'] }),
  ]) as { since: string; sections: { heading: string; groups: { entries: { key: string }[] }[] }[] }
  const section = (heading: string) => notes.sections.find((candidate) => candidate.heading === heading)
  const keys = (heading: string) => section(heading)?.groups.flatMap((group) => group.entries.map((entry) => entry.key)) ?? []
  const lead = (heading: string, leftOut: string[] = []) => getSectionLead(section(heading), notes.since, new Set(leftOut))

  assert.equal(lead('Yesterday'), 'Nothing moved since yesterday.')
  assert.equal(lead('Waiting on'), 'Not waiting on anyone.')
  assert.equal(lead('Blockers'), '1 blocked')
  assert.equal(getSectionTone(section('Blockers'), new Set()), 'critical')
  assert.equal(lead('Today'), '1 to fix · 1 to wrap up')
  assert.equal(lead('Today', keys('Today').slice(0, 1)), '1 to wrap up')

  const allOut = new Set(keys('Blockers'))
  assert.equal(countSectionEntries(section('Blockers'), allOut), 0)
  assert.equal(lead('Blockers', [...allOut]), 'Everything is left out of the copy')
  assert.equal(getSectionTone(section('Blockers'), allOut), 'positive')
})
