import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { WorkItemUpdate } from '../src/ado/types.ts'

// sprintRetrospective.ts imports its siblings without file extensions, so Vite loads it rather than Node directly.
const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { classifyRetrospectiveItem, getClosedSprints, getNextSprint, summarizeRetrospective } =
  await server.ssrLoadModule('/src/features/standup/utils/sprintRetrospective.ts')
const { filterRetrospectiveItems, getDailyScopeChanges } = await server.ssrLoadModule('/src/features/standup/utils/retrospectiveDisplay.ts')

const SPRINT = { name: 'Sprint 5', path: 'Proj\\Sprint 5', startDate: '2025-03-03T00:00:00Z', finishDate: '2025-03-14T00:00:00Z' }
const NEXT = { name: 'Sprint 6', path: 'Proj\\Sprint 6' }
const SCOPE = {
  areaPath: 'Proj\\Team',
  workItemTypes: [],
  nextSprint: NEXT,
  statesByType: {
    'product backlog item': [
      { name: 'New', category: 'Proposed' },
      { name: 'Committed', category: 'InProgress' },
      { name: 'Done', category: 'Completed' },
      { name: 'Removed', category: 'Removed' },
    ],
  },
}

/** A revision at local `day` (March 2025) and `hour`, with the given field values. */
function rev(day: number, hour: number, fields: Record<string, unknown>): WorkItemUpdate {
  return {
    fields: Object.fromEntries(Object.entries({ ...fields, 'System.ChangedDate': new Date(2025, 2, day, hour).toISOString() })
      .map(([name, value]) => [name, { newValue: value }])),
  }
}

const created = (day: number, iteration = SPRINT.path, extra: Record<string, unknown> = {}) => rev(day, 9, {
  'System.Title': 'Item',
  'System.WorkItemType': 'Product Backlog Item',
  'System.State': 'New',
  'System.AreaPath': 'Proj\\Team\\Web',
  'System.IterationPath': iteration,
  'Microsoft.VSTS.Scheduling.Effort': 3,
  ...extra,
})

const classify = (updates: WorkItemUpdate[]) => classifyRetrospectiveItem(1, updates, SPRINT, SCOPE)
const WINDOW_SCOPE = {
  ...SCOPE,
  nextSprint: { ...NEXT, startDate: '2025-03-17T00:00:00Z' },
  previousSprint: { name: 'Sprint 4', path: 'Proj\\Sprint 4', finishDate: '2025-02-28T00:00:00Z' },
  testingStates: ['Ready for  Testing'],
  statesByType: {
    'product backlog item': [...SCOPE.statesByType['product backlog item'], { name: 'Ready for Testing', category: 'Resolved' }],
  },
}
const classifyInWindow = (updates: WorkItemUpdate[]) => classifyRetrospectiveItem(1, updates, SPRINT, WINDOW_SCOPE)
const names = (trail: { displayName?: string }[]) => trail.map((entry) => entry.displayName)

test('a planned item finished during the sprint is completed and counts toward velocity', () => {
  const item = classify([created(1), rev(10, 12, { 'System.State': 'Done', 'Microsoft.VSTS.Scheduling.Effort': 5 })])
  assert.equal(item.planned, true)
  assert.equal(item.outcome, 'completed')
  assert.equal(item.plannedEffort, 3)
  assert.equal(item.effort, 5)
})

test('an item that joins mid-sprint is added, with the time it joined', () => {
  const item = classify([created(1, 'Proj\\Backlog'), rev(5, 10, { 'System.IterationPath': SPRINT.path })])
  assert.equal(item.planned, false)
  assert.equal(item.addedAt, new Date(2025, 2, 5, 10).getTime())
  assert.equal(item.outcome, 'carried-over')
})

test('an item finished before the sprint started and moved in is already done, not completed', () => {
  const item = classify([created(1, 'Proj\\Sprint 4', { 'System.State': 'Done' }), rev(5, 10, { 'System.IterationPath': SPRINT.path })])
  assert.equal(item.outcome, 'already-done')
  assert.equal(summarizeRetrospective([item]).velocity, 0)
})

test('work finished early in the next sprint and pulled back on the last day is added and completed', () => {
  const item = classify([
    created(1, NEXT.path),
    rev(11, 10, { 'System.State': 'Committed' }),
    rev(13, 15, { 'System.State': 'Done' }),
    rev(14, 16, { 'System.IterationPath': SPRINT.path }),
  ])
  assert.equal(item.planned, false)
  assert.equal(item.addedAt, new Date(2025, 2, 14, 16).getTime())
  assert.equal(item.outcome, 'completed')
  assert.equal(item.completedAt, new Date(2025, 2, 13, 15).getTime())
  assert.equal(summarizeRetrospective([item]).velocityAdded, 3)
})

test('an item reopened before the sprint ends is carried over, not completed', () => {
  const item = classify([created(1), rev(6, 12, { 'System.State': 'Done' }), rev(12, 12, { 'System.State': 'Committed' })])
  assert.equal(item.outcome, 'carried-over')
  assert.equal(item.movedOnLastDay, undefined)
})

test('a move to the next sprint on the last day is carried over', () => {
  const item = classify([created(1), rev(14, 16, { 'System.IterationPath': NEXT.path })])
  assert.equal(item.outcome, 'carried-over')
  assert.equal(item.movedOnLastDay, true)
  assert.equal(item.destination, 'Sprint 6')
})

test('a move to the next sprint before the last day is moved out', () => {
  const item = classify([created(1), rev(13, 16, { 'System.IterationPath': NEXT.path })])
  assert.equal(item.outcome, 'moved-out')
  assert.equal(item.destination, 'Sprint 6')
})

test('daily movement keeps weekend changes on their local dates and excludes close-out carry-over', () => {
  const days = getDailyScopeChanges({ sprint: SPRINT, items: [
    classify([created(8), rev(9, 23, { 'System.IterationPath': NEXT.path })]),
    classify([created(8), rev(14, 15, { 'System.IterationPath': NEXT.path })]),
    classify([created(1), rev(10, 0, { 'System.IterationPath': 'Proj\\Backlog' })]),
  ] })
  assert.equal(days.length, 12)
  assert.deepEqual(days.slice(5, 8), [
    { day: new Date(2025, 2, 8).getTime(), added: 2, 'moved-out': 0 },
    { day: new Date(2025, 2, 9).getTime(), added: 0, 'moved-out': 1 },
    { day: new Date(2025, 2, 10).getTime(), added: 0, 'moved-out': 1 },
  ])
  assert.equal(days.at(-1)['moved-out'], 0)
})

test('a last-day move past the next sprint is moved out', () => {
  const item = classify([created(1), rev(14, 16, { 'System.IterationPath': 'Proj\\Sprint 7' })])
  assert.equal(item.outcome, 'moved-out')
  assert.equal(item.destination, 'Sprint 7')
})

test('a removed item is moved out, and an item never in the sprint is left out', () => {
  const removed = classify([created(1), rev(14, 10, { 'System.State': 'Removed' })])
  assert.equal(removed.outcome, 'moved-out')
  assert.equal(removed.destination, 'Removed (Removed)')
  assert.equal(classify([created(1, 'Proj\\Backlog')]), null)
  assert.equal(classify([created(1, SPRINT.path, { 'System.AreaPath': 'Proj\\Other' })]), null)
})

test('velocity sums completed effort, split by planned and added', () => {
  const items = [
    classify([created(1), rev(6, 12, { 'System.State': 'Done' })]),
    classifyRetrospectiveItem(2, [created(1, 'Proj\\Backlog', { 'Microsoft.VSTS.Scheduling.Effort': 2 }), rev(4, 10, { 'System.IterationPath': SPRINT.path }), rev(7, 10, { 'System.State': 'Done' })], SPRINT, SCOPE),
    classifyRetrospectiveItem(3, [created(1, SPRINT.path, { 'Microsoft.VSTS.Scheduling.Effort': undefined }), rev(7, 10, { 'System.State': 'Done' })], SPRINT, SCOPE),
  ]
  const totals = summarizeRetrospective(items)
  assert.equal(totals.velocity, 5)
  assert.equal(totals.velocityPlanned, 3)
  assert.equal(totals.velocityAdded, 2)
  assert.equal(totals.unestimatedCompleted, 1)
  assert.equal(totals.planned, 2)
  assert.equal(totals.added, 1)
})

test('added effort includes unfinished and removed additions at their last in-sprint estimates', () => {
  const totals = summarizeRetrospective([
    classify([created(4), rev(7, 10, { 'System.State': 'Done', 'Microsoft.VSTS.Scheduling.Effort': 5 })]),
    classify([created(5, SPRINT.path, { 'Microsoft.VSTS.Scheduling.Effort': 8 })]),
    classify([created(6), rev(9, 10, { 'System.IterationPath': NEXT.path, 'Microsoft.VSTS.Scheduling.Effort': 20 })]),
    classify([created(7, SPRINT.path, { 'Microsoft.VSTS.Scheduling.Effort': undefined })]),
    classify([created(1), rev(14, 15, { 'System.IterationPath': NEXT.path })]),
  ])
  assert.equal(totals.added, 4)
  assert.equal(totals.addedEffort, 16)
  assert.equal(totals.unestimatedAdded, 1)
  assert.equal(totals.velocityAdded, 5)
  assert.equal(totals.carriedOver, 3)
  assert.equal(totals.carriedOverEffort, 11)
  assert.equal(totals.unestimatedCarriedOver, 1)
})

test('carried-over work QA finishes after close-out and before the next sprint is marked, but not counted as velocity', () => {
  const moved = classifyInWindow([created(1), rev(14, 15, { 'System.IterationPath': NEXT.path }), rev(15, 11, { 'System.State': 'Done' })])
  assert.equal(moved.outcome, 'carried-over')
  assert.equal(moved.movedOnLastDay, true)
  assert.equal(moved.weekendDoneAt, new Date(2025, 2, 15, 11).getTime())
  const stayed = classifyInWindow([created(1), rev(16, 20, { 'System.State': 'Done' })])
  assert.equal(stayed.weekendDoneAt, new Date(2025, 2, 16, 20).getTime())
  const totals = summarizeRetrospective([moved, stayed])
  assert.equal(totals.weekendDone, 2)
  assert.equal(totals.carriedOver, 2)
  assert.equal(totals.carriedOverEffort, 6)
  assert.equal(totals.velocity, 0)

  assert.equal(classifyInWindow([created(1), rev(17, 9, { 'System.State': 'Done' })]).weekendDoneAt, undefined)
  assert.equal(classify([created(1), rev(15, 11, { 'System.State': 'Done' })]).weekendDoneAt, undefined)
})

test('only work carried from the previous sprint and finished after close-out is finished between sprints', () => {
  const carried = [created(-3, 'Proj\\Sprint 4'), rev(0, 15, { 'System.IterationPath': SPRINT.path }), rev(1, 11, { 'System.State': 'Done' })]
  const item = classifyInWindow(carried)
  assert.equal(item.planned, true)
  assert.equal(item.outcome, 'between-sprints')
  assert.equal(item.creditedSprint, 'Sprint 4')
  assert.equal(classifyInWindow([...carried, rev(3, 10, { 'System.IterationPath': 'Proj\\Sprint 4' })]).outcome, 'between-sprints')
  const totals = summarizeRetrospective([item])
  assert.equal(totals.betweenSprints, 1)
  assert.equal(totals.alreadyDone, 0)
  assert.equal(totals.velocity, 0)

  const longDone = classifyInWindow([created(-6, SPRINT.path, { 'System.State': 'Done' })])
  assert.equal(longDone.outcome, 'already-done')
  assert.equal(classifyInWindow([created(1, SPRINT.path, { 'System.State': 'Done' })]).outcome, 'already-done')
  assert.equal(classifyInWindow([created(-3, 'Proj\\Sprint 4'), rev(0, 10, { 'System.State': 'Done' }),
    rev(0, 15, { 'System.IterationPath': SPRINT.path })]).outcome, 'already-done')
  assert.equal(classifyInWindow([created(-3, 'Proj\\Sprint 4'), rev(0, 15, { 'System.IterationPath': SPRINT.path }),
    rev(0, 18, { 'System.State': 'Done' })]).outcome, 'between-sprints')
  assert.equal(classify(carried).outcome, 'already-done')
})

test('the assignment trail stops at the last hand-off to testing, ordered by when each person last held the item', () => {
  const item = classifyInWindow([
    created(1, SPRINT.path, { 'System.AssignedTo': 'Ada <ada@example.com>' }),
    rev(3, 10, { 'System.AssignedTo': 'Grace <grace@example.com>' }),
    rev(5, 10, { 'System.AssignedTo': 'Ada <ada@example.com>' }),
    rev(8, 10, { 'System.State': 'Ready for Testing', 'System.AssignedTo': 'Quinn <quinn@example.com>' }),
    rev(9, 10, { 'System.State': 'Done' }),
  ])
  assert.equal(item.outcome, 'completed')
  assert.deepEqual(names(item.assignmentTrail), ['Grace', 'Ada'])
  assert.equal(item.finalAssignee.displayName, 'Quinn')
  assert.equal(item.handedOffAt, new Date(2025, 2, 8, 10).getTime())

  const sentBack = classifyInWindow([
    created(1, SPRINT.path, { 'System.AssignedTo': 'Ada <ada@example.com>' }),
    rev(8, 10, { 'System.State': 'Ready for Testing', 'System.AssignedTo': 'Quinn <quinn@example.com>' }),
    rev(9, 10, { 'System.State': 'Committed', 'System.AssignedTo': 'Grace <grace@example.com>' }),
  ])
  assert.equal(sentBack.outcome, 'carried-over')
  assert.equal(sentBack.handedOffAt, undefined)
  assert.equal(names(sentBack.assignmentTrail).at(-1), 'Grace')
})

test('closed sprints are the past dated ones, newest first, and the next sprint follows by start date', () => {
  const iterations = [
    { name: 'S4', path: 'P\\S4', timeFrame: 'past', startDate: '2025-02-17T00:00:00Z', finishDate: '2025-02-28T00:00:00Z' },
    { name: 'S5', path: 'P\\S5', timeFrame: 'past', startDate: '2025-03-03T00:00:00Z', finishDate: '2025-03-14T00:00:00Z' },
    { name: 'S6', path: 'P\\S6', timeFrame: 'current', startDate: '2025-03-17T00:00:00Z', finishDate: '2025-03-28T00:00:00Z' },
    { name: 'Backlog', path: 'P', timeFrame: 'past' },
  ]
  assert.deepEqual(getClosedSprints(iterations).map((sprint: { name: string }) => sprint.name), ['S5', 'S4'])
  assert.equal(getNextSprint(iterations, iterations[0]).name, 'S5')
})

test('the quick filter matches the text a row shows, ignoring case and surrounding spaces', () => {
  const items = [
    { id: 101, title: 'Fix login', workItemType: 'Bug', state: 'Done', assignedTo: 'Ada Lovelace', planned: true, outcome: 'completed', effort: 3 },
    { id: 202, title: 'Export report', workItemType: 'Product Backlog Item', state: 'Committed', planned: false, outcome: 'moved-out', destination: 'Sprint 7' },
    { id: 303, title: 'Tidy styles', workItemType: 'Bug', state: 'In Progress', planned: true, outcome: 'carried-over', movedOnLastDay: true, destination: 'Sprint 6' },
  ]
  const ids = (filter: string) => filterRetrospectiveItems(items, filter).map((item: { id: number }) => item.id)
  assert.equal(filterRetrospectiveItems(items, '  '), items)
  assert.equal(filterRetrospectiveItems(items, 'e'), items)
  assert.deepEqual(ids('BUG 101'), [101])
  assert.deepEqual(ids(' sprint 7 '), [202])
  assert.deepEqual(ids('moved to sprint 6'), [303])
  assert.deepEqual(ids('unassigned'), [202, 303])
  assert.deepEqual(ids('added'), [202])
  assert.deepEqual(ids('carried over'), [303])
  assert.deepEqual(ids('—'), [])
})
