import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { act, createElement, Fragment } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import type { SprintCloseoutCandidate } from '../src/ado/workItemsApi.ts'
import type { TeamIterationOption } from '../src/ado/types.ts'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
for (const name of ['localStorage', 'sessionStorage'] as const) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] })
  after(() => descriptor ? Object.defineProperty(globalThis, name, descriptor) : Reflect.deleteProperty(globalThis, name))
}
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, Document: dom.window.Document,
  Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
  ShadowRoot: dom.window.ShadowRoot, MutationObserver: dom.window.MutationObserver,
  DOMParser: dom.window.DOMParser,
  IS_REACT_ACT_ENVIRONMENT: true,
})
const { createRoot } = await import('react-dom/client')
const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, ssr: { noExternal: [/^@stratakit\//] } })
after(async () => { await server.close(); dom.window.close() })
const { Root } = await server.ssrLoadModule('@stratakit/mui')
const { useSprintCloseout } = await server.ssrLoadModule('/src/features/standup/hooks/useSprintCloseout.ts')
const { SprintCloseoutBanner, SprintCloseoutDialog, SprintCloseoutNoticeToast } = await server.ssrLoadModule('/src/features/standup/components/SprintCloseoutDialog.tsx')
const { WorkItemPreconditionError } = await server.ssrLoadModule('/src/ado/workItemUpdateApi.ts')

/** A local date `offset` days from today, as Azure DevOps gives sprint dates. */
function day(offset: number, hour?: number): string {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  if (hour !== undefined) {
    date.setHours(hour, 0, 0, 0)
    return date.toISOString()
  }
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

const team = { id: 'team', orgName: 'org', projectName: 'Project', areaPath: 'Project\\Team', displayName: 'Team', teamName: 'Team', repoName: '', iterationPath: 'Project' }
const statesByType = {
  'product backlog item': [
    { name: 'New', category: 'Proposed' }, { name: 'Committed', category: 'InProgress' },
    { name: 'Done', category: 'Completed' }, { name: 'Removed', category: 'Removed' },
  ],
}
const NONE: never[] = []
const NO_IDS = {}
const item = (id: number, state: string, iterationPath: string, fields: Partial<SprintCloseoutCandidate> = {}): SprintCloseoutCandidate => ({
  id, title: `Item ${id}`, state, workItemType: 'Product Backlog Item', iterationPath, effort: 2,
  assignedTo: { displayName: 'Dev', uniqueName: 'dev@example.invalid' }, ...fields,
})

type Move = { id: number; changes: unknown; expected: unknown; options: unknown }

function fakeEngine({ candidates, items = [], move = async () => {} }: {
  candidates: (closingPath: string, nextPath: string | null) => { closing: SprintCloseoutCandidate[]; next: SprintCloseoutCandidate[] }
  items?: SprintCloseoutCandidate[]
  move?: (id: number) => Promise<void>
}) {
  const moves: Move[] = []
  const reads: number[][] = []
  return {
    moves,
    reads,
    async getSprintCloseoutCandidates(_team: unknown, closingPath: string, nextPath: string | null) { return candidates(closingPath, nextPath) },
    async getSprintCloseoutItems(_team: unknown, ids: number[]) {
      reads.push(ids)
      return items
    },
    async updateWorkItem(_team: unknown, id: number, changes: unknown, expected: unknown, options: unknown) {
      moves.push({ id, changes, expected, options })
      await move(id)
      return { id }
    },
  }
}

function Harness({ engine, teamId, iterations, closingPath, onFinished }: {
  engine: unknown
  teamId: string
  iterations: TeamIterationOption[]
  closingPath: string
  onFinished: () => void
}) {
  const controller = useSprintCloseout({
    engine, team: { ...team, id: teamId }, iterations, statesByType, boardWorkItemTypes: NONE, tagRules: NONE, boardItems: NONE,
    rolledOverItemIds: NO_IDS, active: false, onFinished,
  })
  return createElement(Fragment, null,
    createElement('button', { onClick: () => controller.open(closingPath) }, 'Open close-out'),
    controller.lastCloseout ? createElement(SprintCloseoutBanner, { controller, record: controller.lastCloseout, onShowMoved: () => {} }) : null,
    createElement(SprintCloseoutDialog, { controller, teamName: 'Team', onApply: () => controller.apply() }),
    createElement(SprintCloseoutNoticeToast, { notice: controller.notice, onClose: controller.dismissNotice }),
  )
}

async function render(t: TestContext, props: Parameters<typeof Harness>[0]) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  await act(async () => root.render(createElement(Root, null, createElement(Harness, props))))
  return host
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
async function waitFor(check: () => boolean, what: string) {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (check()) return
    await settle()
  }
  assert.fail(`Timed out waiting for ${what}`)
}
const click = (element: Element) => act(async () => (element as HTMLElement).click())
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
const heading = () => dialog()?.querySelector('h2')?.textContent ?? ''
const buttons = (scope: ParentNode, text: string) => [...scope.querySelectorAll('button')].filter((element) => element.textContent?.trim() === text)
const button = (scope: ParentNode, text: string) => {
  const [found] = buttons(scope, text)
  assert.ok(found, `button "${text}"`)
  return found
}
const isDisabled = (element: HTMLButtonElement) => element.disabled || element.getAttribute('aria-disabled') === 'true'
const memoryOf = (teamId: string) => JSON.parse(localStorage.getItem(`standup:sprint-closeout:${teamId}`) ?? 'null')

test('closing out an ended sprint reviews the plan, moves only what was checked, records it, and undoes it', async (t) => {
  const S1: TeamIterationOption = { name: 'S1', path: 'Project\\S1', timeFrame: 'past', startDate: day(-16), finishDate: day(-3) }
  const S2: TeamIterationOption = { name: 'S2', path: 'Project\\S2', timeFrame: 'current', startDate: day(-2), finishDate: day(11) }
  const S3: TeamIterationOption = { name: 'S3', path: 'Project\\S3', timeFrame: 'future', startDate: day(12), finishDate: day(25) }
  const engine = fakeEngine({
    candidates: (closingPath, nextPath) => {
      assert.deepEqual([closingPath, nextPath], [S1.path, S2.path])
      return {
        closing: [item(1, 'Committed', S1.path), item(2, 'Committed', S1.path), item(3, 'Done', S1.path)],
        next: [
          item(4, 'Done', S2.path, { completedAt: day(-5, 12) }),
          item(5, 'Done', S2.path, { completedAt: day(-1, 12) }),
          item(6, 'Committed', S2.path),
        ],
      }
    },
    items: [item(1, 'Committed', S2.path), item(4, 'Done', S1.path)],
    move: async (id) => {
      if (id === 2) throw new WorkItemPreconditionError(2, { title: 'Item 2', state: 'Done', tags: [] }, { id: 2, rev: 3 })
    },
  })
  let finished = 0
  const host = await render(t, { engine, teamId: 'team-ended', iterations: [S1, S2, S3], closingPath: S1.path, onFinished: () => { finished += 1 } })

  await click(button(host, 'Open close-out'))
  await waitFor(() => Boolean(dialog()?.textContent?.includes('Moves 2 items to S2 and 1 into S1.')), 'the review')
  assert.equal(heading(), 'Close out S1')
  assert.equal(engine.moves.length, 0, 'opening the review changes nothing')
  const move = button(dialog()!, 'Move 3 items')
  assert.equal(isDisabled(move), false, 'an ended sprint needs no early-close confirmation')
  assert.match(dialog()!.textContent!, /Done .+, after S1 ended/, 'work done after the sprint is listed, unchecked')

  await click(move)
  await waitFor(() => heading() === 'S1 is closed out · 1 to check', 'the result')
  assert.deepEqual(engine.moves, [
    { id: 1, changes: { iterationPath: S2.path }, expected: { iterationPath: S1.path }, options: { preconditions: { stateIn: ['New', 'Committed'] }, bulk: true } },
    { id: 2, changes: { iterationPath: S2.path }, expected: { iterationPath: S1.path }, options: { preconditions: { stateIn: ['New', 'Committed'] }, bulk: true } },
    { id: 4, changes: { iterationPath: S1.path }, expected: { iterationPath: S2.path }, options: { preconditions: { stateIn: ['Done'] }, bulk: true } },
  ])
  assert.equal(finished, 1, 'the board reloads once, after the run')
  assert.ok(dialog()!.textContent!.includes('Done since the review, so it stays in S1.'))
  const saved = memoryOf('team-ended')
  assert.deepEqual(saved.closedPaths, [S1.path])
  assert.deepEqual(saved.last.moves.map((entry: { id: number }) => entry.id), [1, 4])
  assert.ok(host.textContent!.includes('Closed out S1'), 'the banner offers Undo')

  await click(button(dialog()!, 'Undo close-out…'))
  await waitFor(() => Boolean(dialog() && buttons(dialog()!, 'Move 2 items back').length), 'the undo review')
  assert.equal(heading(), 'Undo the S1 close-out?')
  assert.deepEqual(engine.reads, [[1, 4]])
  await click(button(dialog()!, 'Move 2 items back'))
  await waitFor(() => !dialog(), 'the undo to finish')
  assert.deepEqual(engine.moves.slice(3).map(({ id, changes, expected }) => ({ id, changes, expected })), [
    { id: 1, changes: { iterationPath: S1.path }, expected: { iterationPath: S2.path } },
    { id: 4, changes: { iterationPath: S2.path }, expected: { iterationPath: S1.path } },
  ])
  const toast = document.querySelector('[role="alert"]')
  assert.match(toast?.textContent ?? '', /^Moved 2 items back to where they were before /)
  assert.deepEqual(memoryOf('team-ended'), { closedPaths: [], hiddenNudgePaths: [], last: null })
  assert.equal(host.textContent!.includes('Closed out S1'), false, 'nothing is left to undo')
})

test('closing early needs a confirmation, a run cannot be dismissed, and Stop lands between items', async (t) => {
  const E1: TeamIterationOption = { name: 'E1', path: 'Project\\E1', timeFrame: 'current', startDate: day(-3), finishDate: day(10) }
  const E2: TeamIterationOption = { name: 'E2', path: 'Project\\E2', timeFrame: 'future', startDate: day(11), finishDate: day(24) }
  let release = () => {}
  const engine = fakeEngine({
    candidates: () => ({ closing: [item(1, 'Committed', E1.path), item(2, 'New', E1.path)], next: [] }),
    move: (id) => (id === 1 ? new Promise<void>((resolve) => { release = resolve }) : Promise.resolve()),
  })
  const host = await render(t, { engine, teamId: 'team-early', iterations: [E1, E2], closingPath: E1.path, onFinished: () => {} })

  await click(button(host, 'Open close-out'))
  await waitFor(() => Boolean(dialog() && buttons(dialog()!, 'Move 2 items').length), 'the review')
  assert.match(dialog()!.textContent!, /E1 still has \d+ working days left/)
  assert.ok(dialog()!.textContent!.includes('Confirm closing E1 early to continue'))
  assert.equal(isDisabled(button(dialog()!, 'Move 2 items')), true)
  const ack = [...dialog()!.querySelectorAll('label')].find((label) => label.textContent?.includes('Close E1 early anyway'))!.querySelector('input')!
  await click(ack)
  assert.equal(isDisabled(button(dialog()!, 'Move 2 items')), false)

  await click(button(dialog()!, 'Move 2 items'))
  await waitFor(() => heading() === 'Moving 2 items…', 'the run to start')
  await act(async () => {
    dialog()!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  })
  assert.ok(dialog(), 'Escape does not close a running close-out')
  assert.ok(dialog()!.textContent!.includes("A run can't be cancelled halfway."))
  await click(button(dialog()!, 'Stop after this item'))
  assert.ok(buttons(dialog()!, 'Stopping…').length)
  await act(async () => release())
  await waitFor(() => heading() === 'Stopped after 1 of 2', 'the stop')
  assert.deepEqual(engine.moves.map((entry) => entry.id), [1])
  assert.equal(memoryOf('team-early').last.stopped, true)

  await click(button(dialog()!, 'Move the remaining 1'))
  await waitFor(() => heading() === 'E1 is closed out', 'the rest to move')
  assert.deepEqual(engine.moves.map((entry) => entry.id), [1, 2])
  const saved = memoryOf('team-early')
  assert.deepEqual(saved.last.moves.map((entry: { id: number }) => entry.id), [1, 2], 'both runs belong to one close-out')
  assert.equal(saved.last.stopped, undefined)
})
