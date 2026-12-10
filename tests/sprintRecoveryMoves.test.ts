import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { moveItemsToSprint, reassignItem } = await server.ssrLoadModule('/src/features/standup/utils/sprintRecoveryMoves.ts')
const { WorkItemConflictError, WorkItemNotSavedError } = await server.ssrLoadModule('/src/ado/workItemUpdateApi.ts')

const team = { orgName: 'org', projectName: 'project' }
const billy = { displayName: 'Billy Jones', uniqueName: 'billy@example.com' }
const alex = { displayName: 'Alex Smith', uniqueName: 'alex@example.com' }

type Call = { id: number; changes: unknown; expected: unknown; options?: { preconditions?: unknown; bulk?: boolean } }

function createEngine(fail: (call: Call) => Error | null = () => null) {
  const calls: Call[] = []
  return {
    calls,
    engine: {
      async updateWorkItem(_team: unknown, id: number, changes: unknown, expected: unknown, options?: Call['options']) {
        const call = { id, changes, expected, options }
        calls.push(call)
        const error = fail(call)
        if (error) throw error
        return {}
      },
    },
  }
}

const card = (id: number, extra: Record<string, unknown> = {}) => ({
  id, title: `Item ${id}`, status: 'New', state: 'New', iterationPath: 'Project\\Sprint 1', ...extra,
})

test('handing out an unassigned item expects it to still be unassigned, and undo clears it again', async () => {
  const { engine, calls } = createEngine()
  const change = await reassignItem(engine, team, card(7), billy)
  assert.deepEqual(calls[0], {
    id: 7,
    changes: { assignedTo: billy },
    expected: { assignedTo: undefined },
    options: { preconditions: { stateIn: ['New'] } },
  })
  assert.equal(Object.hasOwn(calls[0].expected as object, 'assignedTo'), true)

  await change.undo()
  assert.deepEqual(calls[1], { id: 7, changes: { assignedTo: null }, expected: { assignedTo: billy }, options: undefined })
})

test('rebalancing expects the current owner, and undo hands the item back to them', async () => {
  const { engine, calls } = createEngine()
  const change = await reassignItem(engine, team, card(8, { assignedTo: alex }), billy)
  assert.deepEqual(calls[0].expected, { assignedTo: alex })
  await change.undo()
  assert.deepEqual(calls[1].changes, { assignedTo: alex })
  assert.deepEqual(calls[1].expected, { assignedTo: billy })
})

test('a developer without an account identifier is refused before anything is written', async () => {
  const { engine, calls } = createEngine()
  await assert.rejects(reassignItem(engine, team, card(9), { displayName: 'No Account' }), /account identifier/)
  assert.equal(calls.length, 0)
})

test('a change someone else made first surfaces as the error and is not retried', async () => {
  const conflict = new WorkItemConflictError(7, ['assignedTo'], {}, {})
  const { engine, calls } = createEngine(() => conflict)
  await assert.rejects(reassignItem(engine, team, card(7), billy), /changed in Azure DevOps/)
  assert.equal(calls.length, 1)
})

test('moving to the next sprint changes only the iteration path, guarded by where each item is now', async () => {
  const { engine, calls } = createEngine()
  const outcome = await moveItemsToSprint(engine, team, [card(1), card(2, { state: 'Active' })], 'Project\\Sprint 2')
  assert.deepEqual(outcome.moved, [1, 2])
  assert.deepEqual(calls.map((call) => [call.id, call.changes, call.expected, call.options]), [
    [1, { iterationPath: 'Project\\Sprint 2' }, { iterationPath: 'Project\\Sprint 1' }, { preconditions: { stateIn: ['New'] }, bulk: true }],
    [2, { iterationPath: 'Project\\Sprint 2' }, { iterationPath: 'Project\\Sprint 1' }, { preconditions: { stateIn: ['Active'] }, bulk: true }],
  ])

  await outcome.undo()
  assert.deepEqual(calls.slice(2).map((call) => [call.id, call.changes, call.expected]), [
    [1, { iterationPath: 'Project\\Sprint 1' }, { iterationPath: 'Project\\Sprint 2' }],
    [2, { iterationPath: 'Project\\Sprint 1' }, { iterationPath: 'Project\\Sprint 2' }],
  ])
})

test('an item that changed is reported and left, and the rest still move; undo only touches what moved', async () => {
  const { engine, calls } = createEngine((call) => call.id === 2 ? new Error('#2 is Active now') : null)
  const outcome = await moveItemsToSprint(engine, team, [card(1), card(2), card(3)], 'Project\\Sprint 2')
  assert.deepEqual(outcome.moved, [1, 3])
  assert.deepEqual(outcome.failed, [{ id: 2, message: '#2 is Active now' }])
  assert.deepEqual(outcome.skipped, [])

  calls.length = 0
  await outcome.undo()
  assert.deepEqual(calls.map((call) => call.id), [1, 3])
})

test('a refused write stops the run, since the rest would be refused too', async () => {
  const { engine, calls } = createEngine(() => new WorkItemNotSavedError())
  const outcome = await moveItemsToSprint(engine, team, [card(1), card(2), card(3)], 'Project\\Sprint 2')
  assert.equal(calls.length, 1)
  assert.deepEqual(outcome.moved, [])
  assert.deepEqual(outcome.failed.map((entry) => entry.id), [1])
  assert.deepEqual(outcome.skipped, [2, 3])
  assert.match(outcome.failed[0].message, /Work Items \(Read & write\)/)
})

test('an item with no sprint is not moved', async () => {
  const { engine, calls } = createEngine()
  const outcome = await moveItemsToSprint(engine, team, [card(4, { iterationPath: undefined })], 'Project\\Sprint 2')
  assert.equal(calls.length, 0)
  assert.equal(outcome.failed.length, 1)
})
