import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import {
  buildRecovery, card, casey, createEngine, failingChecks, hookSprint, nextSprint, readyPr, reviewPr, summary, team,
} from './sprintRecoveryScenario.ts'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: dom.window.localStorage })
after(() => {
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})
Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true })
const { createRoot } = await import('react-dom/client')
const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, ssr: { noExternal: [/^@stratakit\//] } })
after(async () => { await server.close(); dom.window.close() })
const { useSprintRecoveryActions } = await server.ssrLoadModule('/src/features/standup/hooks/useSprintRecoveryActions.ts')
const { getSprintRecovery } = await server.ssrLoadModule('/src/features/standup/utils/sprintRecoveryInput.ts')
const { pickRecoveryPullRequest, findListedPullRequest } = await server.ssrLoadModule('/src/features/standup/utils/sprintRecoveryPullRequest.ts')
const { sprintSnoozeStorageKey } = await server.ssrLoadModule('/src/features/standup/utils/sprintRecoverySnooze.ts')

const sprint = hookSprint
const recovery = buildRecovery(getSprintRecovery) as any
type Actions = ReturnType<typeof useSprintRecoveryActions>

async function setup(t: TestContext, engine: unknown = createEngine().engine, { keepStorage = false } = {}) {
  if (!keepStorage) dom.window.localStorage.clear()
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  const latest = { current: null as unknown as Actions }
  let refreshes = 0
  function Probe({ teamId }: { teamId: string }) {
    latest.current = useSprintRecoveryActions({
      engine, team: { ...team, id: teamId }, recovery, sprint, nextSprint, onRefresh: () => { refreshes++ },
    })
    return null
  }
  const render = (teamId = team.id) => act(async () => root.render(createElement(Probe, { teamId })))
  await render()
  return { actions: () => latest.current, render, refreshes: () => refreshes }
}

test('the scenario has the ideas the tests act on', () => {
  assert.deepEqual(recovery.plan.finish.map((idea: { kind: string; itemId: number }) => [idea.kind, idea.itemId]), [['complete', 1], ['review', 4]])
  assert.deepEqual(recovery.plan.stalled.map((idea: { itemId: number }) => idea.itemId), [2])
  assert.deepEqual(recovery.plan.assign.map((idea: { itemId: number; to: string }) => [idea.itemId, idea.to]), [[3, 'casey ng']])
})

test('a snooze rests an idea for a few days, is remembered, and a second one lasts longer', async (t) => {
  const { actions } = await setup(t)
  assert.equal(actions().ideas.stalled.length, 1)
  assert.equal(actions().snoozes.snoozeDays('stalled:2'), 2)

  await act(async () => actions().snoozes.snooze('stalled:2'))
  assert.equal(actions().ideas.stalled.length, 0)
  assert.deepEqual(actions().snoozes.resting.map((entry) => entry.key), ['stalled:2'])
  assert.equal(JSON.parse(dom.window.localStorage.getItem(sprintSnoozeStorageKey(team.id, 'S1'))!)['stalled:2'].count, 1)

  await act(async () => actions().snoozes.bringBack('stalled:2'))
  assert.equal(actions().ideas.stalled.length, 1)
  assert.equal(actions().snoozes.snoozeDays('stalled:2'), 4, 'an idea that came back and was snoozed again rests longer')
})

test('snoozes belong to a team and sprint, and are read back when the panel reopens', async (t) => {
  const first = await setup(t)
  await act(async () => first.actions().snoozes.snooze('stalled:2'))
  await first.render('other-team')
  assert.equal(first.actions().ideas.stalled.length, 1, 'another team has its own snoozes')

  const reopened = await setup(t, createEngine().engine, { keepStorage: true })
  assert.equal(reopened.actions().ideas.stalled.length, 0)
})

test('handing out an item reports it, can be undone, and undoing removes the line', async (t) => {
  const { engine, updates } = createEngine()
  const { actions } = await setup(t, engine)
  const idea = recovery.plan.assign[0]

  await act(async () => actions().assign(idea, 'casey ng'))
  assert.deepEqual(updates, [{
    id: 3, changes: { assignedTo: casey }, expected: { assignedTo: undefined }, options: { preconditions: { stateIn: ['Approved'] } },
  }])
  assert.equal(actions().progress.size, 0)
  assert.deepEqual(actions().handled.map((change) => [change.lever, change.text, change.canUndo]), [['assign', 'Assigned to Casey', true]])

  await act(async () => actions().undo(actions().handled[0].id))
  assert.deepEqual(updates[1], { id: 3, changes: { assignedTo: null }, expected: { assignedTo: casey }, options: undefined })
  assert.equal(actions().handled.length, 0)
})

test('a failed assignment says why on the idea and reports nothing as done', async (t) => {
  const { engine } = createEngine({ failUpdate: new Error('Someone else assigned it.') })
  const { actions } = await setup(t, engine)
  const idea = recovery.plan.assign[0]

  await act(async () => actions().assign(idea, 'casey ng'))
  assert.deepEqual(actions().progress.get(idea.key), { busy: false, error: 'Someone else assigned it.' })
  assert.equal(actions().handled.length, 0)
})

test('moving items to the next sprint reports what moved, and undo puts them back', async (t) => {
  const { engine, updates } = createEngine()
  const { actions } = await setup(t, engine)

  let outcome: { moved: number[] } | undefined
  await act(async () => { outcome = await actions().moveToNextSprint([2], 'stalled') })
  assert.deepEqual(outcome?.moved, [2])
  assert.deepEqual(updates[0], {
    id: 2, changes: { iterationPath: 'Project\\S2' }, expected: { iterationPath: 'Project\\S1' }, options: { preconditions: { stateIn: ['Approved'] }, bulk: false },
  })
  assert.deepEqual(actions().handled.map((change) => [change.lever, change.text]), [['stalled', 'Moved 1 item to S2']])

  await act(async () => actions().undo(actions().handled[0].id))
  assert.deepEqual(updates[1].changes, { iterationPath: 'Project\\S1' })
  assert.equal(actions().handled.length, 0)
})

test('a failed move reports nothing, and a failed undo keeps the line with its reason', async (t) => {
  const failing = createEngine({ failUpdate: new Error('Azure DevOps could not save the change.') })
  const first = await setup(t, failing.engine)
  let outcome: { moved: number[]; failed: unknown[] } | undefined
  await act(async () => { outcome = await first.actions().moveToNextSprint([2], 'trim') })
  assert.deepEqual(outcome?.moved, [])
  assert.equal(outcome?.failed.length, 1)
  assert.equal(first.actions().handled.length, 0)

  const working = createEngine()
  const second = await setup(t, working.engine)
  await act(async () => { await second.actions().moveToNextSprint([2], 'trim') })
  const id = second.actions().handled[0].id
  working.engine.updateWorkItem = async () => { throw new Error('It changed since.') }
  await act(async () => second.actions().undo(id))
  assert.equal(second.actions().handled[0].status, 'done')
  assert.match(second.actions().handled[0].undoError!, /It changed since\./)
})

test('moving needs a next sprint', async (t) => {
  const { engine } = createEngine()
  dom.window.localStorage.clear()
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  const latest = { current: null as unknown as Actions }
  function Probe() {
    latest.current = useSprintRecoveryActions({ engine, team, recovery, sprint, nextSprint: null, onRefresh: () => {} })
    return null
  }
  await act(async () => root.render(createElement(Probe)))
  await assert.rejects(latest.current.moveToNextSprint([2], 'trim'), /no next sprint/)
})

test('a note reports what can’t be undone under its lever, and a different team starts clean', async (t) => {
  const { actions, render } = await setup(t)
  await act(async () => actions().note('finish', [1], 'Completed PR 20'))
  assert.deepEqual(actions().handled.map((change) => [change.lever, change.text, change.canUndo, change.cards.map((entry) => entry.id)]), [['finish', 'Completed PR 20', false, [1]]])

  await render('other-team')
  assert.equal(actions().handled.length, 0)
})

test('a pull request is read fresh, and only its author can complete it from here', async (t) => {
  const mine = await setup(t, createEngine({ currentUserId: 'me' }).engine)
  let result: { pr: { id: number }; url: string; canComplete: boolean } | undefined
  await act(async () => { result = await mine.actions().openPullRequest(1, 'complete') })
  assert.deepEqual([result?.pr.id, result?.url, result?.canComplete], [20, 'https://example.test/pr/20', true])

  const theirs = await setup(t, createEngine({ currentUserId: 'someone-else' }).engine)
  await act(async () => { result = await theirs.actions().openPullRequest(1, 'complete') })
  assert.equal(result?.canComplete, false)
})

test('a pull request that can’t be acted on says why', async (t) => {
  const { actions } = await setup(t)
  await assert.rejects(actions().openPullRequest(3, 'complete'), /no longer has a pull request that needs this/)
  await assert.rejects(actions().openPullRequest(2, 'review'), /no longer has a pull request/)

  const unlisted = await setup(t, createEngine({ listed: [] }).engine)
  await assert.rejects(unlisted.actions().openPullRequest(1, 'complete'), /PR 20 isn't in the Pull requests list/)
})

test('completing a pull request refreshes the board', async (t) => {
  const engine = { ...createEngine().engine, completePullRequest: async () => ({ ok: true }) }
  const { actions, refreshes } = await setup(t, engine)
  await act(async () => { await actions().completePullRequest({ id: 20, repositoryId: 'repo-1' } as never, {} as never) })
  assert.equal(refreshes(), 1)
})

test('review candidates leave out the item’s owner and anyone who has voted, and best-fit people come first', async (t) => {
  const { actions } = await setup(t)
  let candidates: Array<{ id: string; name: string }> = []
  await act(async () => { candidates = await actions().reviewCandidates(4) })
  assert.deepEqual(candidates.map((candidate) => [candidate.id, candidate.name]), [['casey-id', 'Casey Ng']])

  await act(async () => { candidates = await actions().reviewCandidates(1) })
  assert.deepEqual(candidates, [], 'a PR that doesn’t need review has no one to ask')
})

test('mentioning someone posts an @ mention and rests the idea with a note saying who', async (t) => {
  const { engine, comments } = createEngine()
  const { actions } = await setup(t, engine)
  const pr = await engine.reloadTeamPullRequest(team, { id: 40 })
  const [candidate] = actions().candidatesFor(4, pr as never)
  assert.equal(candidate.name, 'Casey Ng')

  await act(async () => actions().mention('finish:4', pr as never, candidate, '@Casey, this PR is waiting on a review. Can you prioritize it?'))
  assert.deepEqual(comments, [{ id: 40, content: '@<casey-id>, this PR is waiting on a review. Can you prioritize it?' }])
  assert.equal(actions().ideas.finish.some((idea) => idea.key === 'finish:4'), false)
  assert.deepEqual(actions().snoozes.resting.map((entry) => [entry.key, entry.record.note]), [['finish:4', 'Mentioned Casey']])
})

test('a pull request is picked for the idea it was suggested for, and found among the listed ones by repository', () => {
  const failing = summary(30, { checks: failingChecks })
  const both = card(9, 'Active', { activePullRequests: [reviewPr, failing, readyPr] })
  assert.equal(pickRecoveryPullRequest(both, 'review').id, 40)
  assert.equal(pickRecoveryPullRequest(both, 'failing').id, 30)
  assert.equal(pickRecoveryPullRequest(both, 'complete').id, 20)
  assert.equal(pickRecoveryPullRequest(card(9, 'Active', { activePullRequests: [summary(20, { status: 'completed' })] }), 'complete'), null)
  assert.equal(pickRecoveryPullRequest(card(9, 'Active'), 'review'), null)

  const listed = [{ id: 20, repositoryId: 'REPO-2' }, { id: 20, repositoryId: 'Repo-1' }]
  assert.equal(findListedPullRequest(listed, { id: 20, repositoryId: 'repo-1' }), listed[1], 'ids repeat across repositories')
  assert.equal(findListedPullRequest(listed, { id: 20 }), listed[0], 'without a repository, the first with that id')
  assert.equal(findListedPullRequest(listed, { id: 21, repositoryId: 'repo-1' }), null)
})
