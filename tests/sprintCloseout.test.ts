import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { AdoRequestOptions } from '../src/ado/httpClient.ts'
import type { SprintCloseoutCandidate } from '../src/ado/workItemsApi.ts'
import type { TagRule } from '../src/ado/workItemStatus.ts'
import type { TeamIterationOption } from '../src/ado/types.ts'
import type { CloseoutRecord, CloseoutRunRow } from '../src/features/standup/utils/sprintCloseout.ts'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())

const closeout = await server.ssrLoadModule('/src/features/standup/utils/sprintCloseout.ts')
const { updateWorkItemFields, WorkItemPreconditionError } = await server.ssrLoadModule('/src/ado/workItemUpdateApi.ts')
const { AdoAuthError } = await server.ssrLoadModule('/src/ado/httpClient.ts')

const S0: TeamIterationOption = { name: 'S0', path: 'Project\\S0', timeFrame: 'past', startDate: '2025-12-22', finishDate: '2026-01-02' }
const S1: TeamIterationOption = { name: 'S1', path: 'Project\\S1', timeFrame: 'current', startDate: '2026-01-05', finishDate: '2026-01-16' }
const S2: TeamIterationOption = { name: 'S2', path: 'Project\\S2', timeFrame: 'future', startDate: '2026-01-19', finishDate: '2026-01-30' }
const S3: TeamIterationOption = { name: 'S3', path: 'Project\\S3', timeFrame: 'future', startDate: '2026-02-02', finishDate: '2026-02-13' }
const iterations = [S2, S0, S3, S1]
const order = [S2.path, S3.path, 'Project']
const nameOf = closeout.createPathNamer(iterations, 'Project')

const statesByType = {
  'product backlog item': [
    { name: 'New', category: 'Proposed' }, { name: 'Committed', category: 'InProgress' },
    { name: 'Done', category: 'Completed' }, { name: 'Removed', category: 'Removed' },
  ],
  bug: [
    { name: 'New', category: 'Proposed' }, { name: 'Active', category: 'InProgress' }, { name: 'Resolved', category: 'Resolved' },
    { name: 'Closed', category: 'Completed' }, { name: 'Removed', category: 'Removed' },
  ],
  task: [{ name: 'To Do', category: 'Proposed' }, { name: 'In Progress', category: 'InProgress' }, { name: 'Done', category: 'Completed' }],
}
const tagRules: TagRule[] = [{ id: 'parked', tag: 'Parked', action: 'unlisted' }]
const dev = { displayName: 'Dev', uniqueName: 'dev@example.invalid' }

const item = (id: number, state: string, fields: Partial<SprintCloseoutCandidate> = {}): SprintCloseoutCandidate => ({
  id, title: `Item ${id}`, state, workItemType: 'Product Backlog Item', iterationPath: S1.path, sprintName: 'S1',
  assignedTo: dev, effort: 3, ...fields,
})

function makePlan() {
  return closeout.planSprintCloseout({
    closing: S1,
    next: S2,
    candidates: {
      closing: [
        item(10, 'Committed', { effort: 5 }),
        item(11, 'In Progress', { workItemType: 'Task', parentId: 10 }),
        item(12, 'Resolved', { workItemType: 'Bug', assignedTo: undefined }),
        item(13, 'Committed', { tags: ['Parked'] }),
        item(14, 'Done'),
        item(15, 'Removed'),
      ],
      next: [
        item(20, 'Done', { iterationPath: S2.path, completedAt: '2026-01-14T15:00:00Z' }),
        item(21, 'Done', { iterationPath: S2.path, completedAt: '2026-01-21T15:00:00Z' }),
        item(22, 'Committed', { iterationPath: S2.path }),
      ],
    },
    statesByType,
    boardWorkItemTypes: ['Product Backlog Item', 'Bug'],
    tagRules,
  })
}

const ids = (rows: readonly { item: { id: number } }[]) => rows.map((row) => row.item.id).sort((left, right) => left - right)

test('a close-out carries every unfinished state, keeps done and removed items, and backports only work done while the sprint ran', () => {
  const plan = makePlan()
  assert.deepEqual(ids(plan.carry), [10, 12], 'Resolved is not done, so it carries over too')
  assert.deepEqual(ids(plan.hidden), [11, 13])
  assert.deepEqual(ids(plan.staysDone), [14])
  assert.deepEqual(ids(plan.leftAlone), [15])
  assert.equal(plan.nextOpenCount, 1)

  const byId = new Map(closeout.getMovableRows(plan).map((row: { item: { id: number } }) => [row.item.id, row]))
  assert.deepEqual(byId.get(11).notes.map((note: { text: string }) => note.text), ["Tasks aren't shown on the board"])
  assert.equal(byId.get(11).parentRowId, 10)
  assert.deepEqual(byId.get(13).notes.map((note: { text: string }) => note.text), ['Tag rule: “Parked” is Unlisted'])
  assert.ok(byId.get(12).notes.some((note: { text: string }) => note.text === 'Unassigned'))
  // Each move is made only while the item is still in a state of the kind it was reviewed in.
  assert.deepEqual(byId.get(10).stateIn, ['New', 'Committed'])
  assert.deepEqual(byId.get(12).stateIn, ['New', 'Active', 'Resolved'])
  assert.deepEqual(byId.get(20).stateIn, ['Done'])

  assert.deepEqual(plan.backport.map((row: { item: { id: number }; defaultChecked: boolean }) => [row.item.id, row.defaultChecked]), [[20, true], [21, false]])
  assert.match(plan.backport[1].notes[0].text, /after S1 ended/)
})

test('children follow their parent unless given their own destination, and unchecked items stay', () => {
  const plan = makePlan()
  const child = closeout.getMovableRows(plan).find((row: { item: { id: number } }) => row.item.id === 11)
  let selection = closeout.getDefaultSelection(plan)
  const moves = () => closeout.getCloseoutMoves(plan, selection, S2.path)
  const describe = () => closeout.describeCloseoutMoves(moves(), 'S1', nameOf, order)

  assert.equal(describe(), 'Moves 4 items to S2 and 1 into S1.')
  assert.deepEqual(moves().find((move: { id: number }) => move.id === 20), {
    id: 20, title: 'Item 20', workItemType: 'Product Backlog Item', stateIn: ['Done'], kind: 'backport', from: S2.path, to: S1.path,
  })

  selection = { ...selection, destinations: { 10: S3.path } }
  assert.equal(closeout.getCarryDestination(plan, selection, S2.path, 11), S3.path)
  assert.equal(closeout.followsParent(selection, child), true)
  assert.equal(describe(), 'Moves 2 items to S2, 2 to S3 and 1 into S1.')

  selection = { ...selection, destinations: { 10: S3.path, 11: 'Project' } }
  assert.equal(closeout.getCarryDestination(plan, selection, S2.path, 11), 'Project')
  assert.equal(describe(), 'Moves 2 items to S2, 1 to S3, 1 to Project (no sprint) and 1 into S1.')

  // An unchecked parent stays; its child still moves, to the target.
  selection = { checked: { ...selection.checked, 10: false }, destinations: {} }
  assert.equal(closeout.getCarryDestination(plan, selection, S2.path, 11), S2.path)
  assert.equal(closeout.followsParent(selection, child), false)
  assert.deepEqual(ids(closeout.getStayingUnfinished(plan, selection, S2.path)), [10])

  selection = { checked: {}, destinations: {} }
  assert.equal(describe(), 'Nothing is selected to move.')
})

test('a re-check keeps the choices made for items still listed', () => {
  const plan = makePlan()
  const previous = { checked: { 10: false, 21: true, 99: true }, destinations: { 12: S3.path, 20: S3.path } }
  const selection = closeout.getDefaultSelection(plan, previous)
  assert.equal(selection.checked[10], false)
  assert.equal(selection.checked[21], true)
  assert.equal(selection.checked[12], true)
  assert.equal(Object.hasOwn(selection.checked, 99), false)
  assert.deepEqual(selection.destinations, { 12: S3.path }, 'backports have no destination to choose')
})

test('closing early, on the last day, or after the end reads differently, and the nudge comes once per sprint', () => {
  const thursday = new Date(2026, 0, 15)
  const early = closeout.getCloseoutTiming(S1, thursday)
  assert.equal(early.status, 'early')
  assert.equal(closeout.describeCloseoutTiming(early, thursday), '2 working days left, including today')
  assert.equal(closeout.getCloseoutTiming(S1, new Date(2026, 0, 16)).status, 'lastDay')
  assert.equal(closeout.getCloseoutTiming(S1, new Date(2026, 0, 20)).status, 'ended')

  const memory = { closedPaths: [], hiddenNudgePaths: [] }
  assert.equal(closeout.getCloseoutNudgeCandidate(iterations, memory, new Date(2026, 0, 13)), null)
  assert.deepEqual(closeout.getCloseoutNudgeCandidate(iterations, memory, thursday), { sprint: S1, kind: 'ending' })
  assert.equal(closeout.describeCloseoutNudge({ sprint: S1, kind: 'ending' }, thursday), 'S1 ends tomorrow')
  assert.equal(closeout.getCloseoutNudgeCandidate(iterations, { ...memory, closedPaths: [S1.path.toUpperCase()] }, thursday), null)
  assert.equal(closeout.getCloseoutNudgeCandidate(iterations, { ...memory, hiddenNudgePaths: [S1.path] }, thursday), null)

  // In the first days of the next sprint, the nudge is for the one that just ended.
  const nextSprint = [{ ...S1, timeFrame: 'past' }, { ...S2, timeFrame: 'current' }]
  assert.deepEqual(closeout.getCloseoutNudgeCandidate(nextSprint, memory, new Date(2026, 0, 20)), { sprint: nextSprint[0], kind: 'ended' })
  assert.equal(closeout.getCloseoutNudgeCandidate(nextSprint, memory, new Date(2026, 0, 22)), null)
})

test('only sprints after the closing one that have not ended, and the backlog, are destinations', () => {
  const destinations = closeout.getCloseoutDestinations(iterations, S0, 'Project', new Date(2026, 0, 20))
  assert.deepEqual(destinations.map((destination: { name: string }) => destination.name), ['S2', 'S3', 'Project (no sprint)'])
  assert.deepEqual(closeout.getCloseableSprints(iterations, new Date(2026, 0, 20)).map((sprint: TeamIterationOption) => sprint.name), ['S2', 'S1', 'S0'])
})

/** A client that answers reads with `read` and fails the test on any PATCH unless `patch` handles it. */
function fakeClient(read: unknown, patch: (options: AdoRequestOptions) => unknown = () => { throw new Error('unexpected PATCH') }) {
  const calls: AdoRequestOptions[] = []
  return {
    patches: () => calls.filter((call) => call.method === 'PATCH'),
    async request(options: AdoRequestOptions) {
      calls.push(options)
      return options.method === 'PATCH' ? patch(options) : read
    },
    async requestPage() { throw new Error('unexpected page request') },
  }
}

test('a move is skipped without writing when the item left the states it was reviewed in', async () => {
  const team = { orgName: 'org', projectName: 'Project' }
  const apiItem = (state: string) => ({
    id: 7, rev: 4, fields: { 'System.Title': 'Card', 'System.State': state, 'System.WorkItemType': 'Bug', 'System.IterationPath': S1.path },
  })
  const finished = fakeClient(apiItem('Closed'))
  await assert.rejects(
    updateWorkItemFields(finished, team, 7, { iterationPath: S2.path }, { iterationPath: S1.path }, { stateIn: ['Active', 'Resolved'] }),
    (error: Error & { current: { state: string } }) => {
      assert.ok(error instanceof WorkItemPreconditionError)
      assert.equal(error.current.state, 'Closed')
      assert.equal(
        closeout.classifyCloseoutError(error, { from: S1.path }, nameOf).why,
        'Closed since the review, so it stays in S1.',
      )
      return true
    },
  )
  assert.equal(finished.patches().length, 0)

  const open = fakeClient(apiItem('resolved'), () => ({ ...apiItem('resolved'), rev: 5, fields: { ...apiItem('resolved').fields, 'System.IterationPath': S2.path } }))
  await updateWorkItemFields(open, team, 7, { iterationPath: S2.path }, { iterationPath: S1.path }, { stateIn: ['Active', 'Resolved'] })
  assert.deepEqual(open.patches().map((call) => call.body), [[
    { op: 'test', path: '/rev', value: 4 },
    { op: 'add', path: '/fields/System.IterationPath', value: S2.path },
  ]])
})

const runRow = (id: number, extra: Partial<CloseoutRunRow> = {}): CloseoutRunRow => ({
  id, title: `Item ${id}`, kind: 'carry', from: S1.path, to: S2.path, status: 'pending', ...extra,
})

test('a run moves one item at a time, records why any did not move, and stops between items', async () => {
  const classify = (error: unknown, row: CloseoutRunRow) => closeout.classifyCloseoutError(error, row, nameOf)
  const current = { state: 'Done', title: 'Item 2', tags: [] }
  const outcomes: Record<number, () => Promise<void>> = {
    2: async () => { throw new WorkItemPreconditionError(2, current, { id: 2, rev: 3 }) },
    3: async () => { throw new Error('Timed out') },
  }
  const changes: number[] = []
  const rows = await closeout.runCloseoutMoves(
    closeout.startCloseoutRun([runRow(1), runRow(2), runRow(3), runRow(4, { kind: 'backport', from: S2.path, to: S1.path })]),
    (row: CloseoutRunRow) => outcomes[row.id]?.() ?? Promise.resolve(),
    { onChange: (next: CloseoutRunRow[]) => changes.push(next.filter((row) => row.status === 'moving').length), shouldStop: () => false, classify },
  )
  assert.deepEqual(rows.map((row: CloseoutRunRow) => row.status), ['moved', 'skipped', 'failed', 'moved'])
  assert.equal(rows[2].why, 'Timed out')
  assert.ok(changes.every((moving) => moving <= 1), 'never more than one item moves at once')
  assert.equal(closeout.describeCloseoutRun(rows, nameOf, order), '1 carried over to S2 · 1 backported · 1 skipped · 1 failed')
  assert.deepEqual(closeout.requeueCloseoutRows(rows, 'failed').map((row: CloseoutRunRow) => row.status), ['moved', 'skipped', 'pending', 'moved'])

  let moved = 0
  const stopped = await closeout.runCloseoutMoves(closeout.startCloseoutRun([runRow(1), runRow(2), runRow(3)]), async () => { moved += 1 }, {
    onChange: () => {}, shouldStop: () => moved >= 1, classify,
  })
  assert.deepEqual(stopped.map((row: CloseoutRunRow) => row.status), ['moved', 'notstarted', 'notstarted'])
  assert.equal(closeout.describeCloseoutRun(stopped, nameOf, order), '1 carried over to S2 · 2 not started')

  // Without the write scope every item would fail alike, so the run ends at the first.
  let attempts = 0
  const denied = await closeout.runCloseoutMoves(closeout.startCloseoutRun([runRow(1), runRow(2)]), async () => {
    attempts += 1
    throw new AdoAuthError(403)
  }, { onChange: () => {}, shouldStop: () => false, classify })
  assert.equal(attempts, 1)
  assert.deepEqual(denied.map((row: CloseoutRunRow) => row.status), ['failed', 'notstarted'])
})

test('the undo record collects every run of one close-out, and survives storage only when it is sound', () => {
  const at = '2026-01-16T22:00:00.000Z'
  const first = closeout.recordCloseoutRun(null, S1, at, [runRow(1, { status: 'moved' }), runRow(2, { status: 'failed' }), runRow(3, { status: 'notstarted' })])
  assert.deepEqual(first.moves.map((move: { id: number }) => move.id), [1])
  assert.equal(first.stopped, true)
  const retried = closeout.recordCloseoutRun(first, S1, at, [runRow(1, { status: 'moved' }), runRow(2, { status: 'moved' }), runRow(3, { status: 'moved' })])
  assert.deepEqual(retried.moves.map((move: { id: number }) => move.id), [1, 2, 3])
  assert.equal(retried.stopped, undefined)
  assert.equal(closeout.recordCloseoutRun(retried, S1, '2026-01-17T00:00:00.000Z', [runRow(9, { status: 'failed' })]), retried)

  const stored = JSON.stringify({ closedPaths: [S1.path, 4], hiddenNudgePaths: 'no', last: { ...retried, moves: [...retried.moves, { id: 'x', from: S1.path, to: S2.path, kind: 'carry' }] } })
  const memory = closeout.parseSprintCloseoutMemory(stored)
  assert.deepEqual(memory.closedPaths, [S1.path])
  assert.deepEqual(memory.hiddenNudgePaths, [])
  assert.deepEqual(memory.last.moves.map((move: { id: number }) => move.id), [1, 2, 3])
  assert.equal(closeout.parseSprintCloseoutMemory(JSON.stringify({ last: { ...retried, moves: [] } })).last, null)
  assert.deepEqual(closeout.parseSprintCloseoutMemory('{oops'), closeout.EMPTY_SPRINT_CLOSEOUT_MEMORY)
})

test('undo moves back only items nobody has moved since, and forgets what it moved back', () => {
  const record: CloseoutRecord = {
    closingPath: S1.path, closingName: 'S1', at: '2026-01-16T22:00:00.000Z',
    moves: [
      { id: 1, title: 'Item 1', kind: 'carry', from: S1.path, to: S2.path },
      { id: 2, title: 'Item 2', kind: 'carry', from: S1.path, to: S2.path },
      { id: 3, title: 'Item 3', kind: 'backport', from: S2.path, to: S1.path },
    ],
  }
  const rows = closeout.planCloseoutUndo(record, [
    item(1, 'Committed', { iterationPath: S2.path.toLowerCase() }),
    item(2, 'Committed', { iterationPath: S3.path }),
  ])
  assert.deepEqual(rows.map((row: { changed: boolean }) => row.changed), [false, true, true])
  assert.deepEqual(closeout.getUndoMoves(rows, { 1: true, 2: true, 3: true }), [
    { id: 1, title: 'Item 1', workItemType: 'Product Backlog Item', kind: 'carry', from: S2.path, to: S1.path },
  ])
  assert.deepEqual(closeout.getUndoMoves(rows, { 1: false }), [])

  const left = closeout.recordCloseoutUndo(record, [runRow(1, { status: 'moved' })])
  assert.deepEqual(left.moves.map((move: { id: number }) => move.id), [2, 3])
  assert.equal(closeout.recordCloseoutUndo(left, [runRow(2, { status: 'moved' }), runRow(3, { status: 'moved' })]), null)
})
