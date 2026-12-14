import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import type { WorkItemSummary } from '../src/ado/types.ts'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: dom.window.localStorage })
Object.assign(globalThis, {
  window: dom.window, document: dom.window.document, Document: dom.window.Document,
  Element: dom.window.Element, HTMLElement: dom.window.HTMLElement, Node: dom.window.Node,
  ShadowRoot: dom.window.ShadowRoot, MutationObserver: dom.window.MutationObserver,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 16),
  cancelAnimationFrame: (handle: number) => clearTimeout(handle),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const { createRoot } = await import('react-dom/client')
const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, ssr: { noExternal: [/^@stratakit\//] } })
after(async () => {
  await server.close()
  dom.window.close()
  if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})
const { Root } = await server.ssrLoadModule('@stratakit/mui')
const { AssignmentsTable } = await server.ssrLoadModule('/src/features/standup/components/AssignmentsTable.tsx')
const { getAssignmentRows, groupAssignments, resolveViewer } = await server.ssrLoadModule('/src/features/standup/utils/myAssignments.ts')
const { createBacklogSprintResolver } = await server.ssrLoadModule('/src/features/standup/utils/backlogSprint.ts')
const { ASSIGNMENTS_COLLAPSED_GROUPS_STORAGE_KEY } = await server.ssrLoadModule('/src/features/standup/utils/lastViews.ts')

const SPRINT = 'Sprint 5'
const me = { id: 'me-id', displayName: 'Ada Lovelace', uniqueName: 'ada@example.com' }
const mine = { displayName: me.displayName, uniqueName: me.uniqueName }
const team = { orgName: 'org', projectName: 'Project' }
const item = (id: number, fields: Partial<WorkItemSummary>): WorkItemSummary => ({
  id, title: `Item ${id}`, status: 'Active', state: 'Active', sprintName: SPRINT, assignedTo: mine, ...fields,
})
const rows = getAssignmentRows(
  [item(1, {}), item(2, { status: 'Done', state: 'Done' })],
  resolveViewer(me, []),
  { currentIterationName: SPRINT },
)

async function render(t: TestContext, grouping: 'move' | 'state') {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  await act(async () => root.render(createElement(Root, null, createElement(AssignmentsTable, {
    groups: groupAssignments(rows, grouping),
    team,
    currentIterationName: SPRINT,
    resolveSprint: createBacklogSprintResolver([]),
    editableIds: new Set<number>(),
  }))))
  return host
}

const toggle = (host: HTMLElement, label: string) => host.querySelector<HTMLElement>(`[aria-label="${label}"]`)
const click = (element: Element) => act(async () => (element as HTMLElement).click())

test('a collapsed group stays collapsed on the next visit, in each view separately', async (t) => {
  localStorage.clear()
  const first = await render(t, 'move')
  const collapse = toggle(first, 'Collapse Done')!
  assert.equal(collapse.getAttribute('aria-expanded'), 'true')
  await click(collapse)
  assert.equal(toggle(first, 'Expand Done')?.getAttribute('aria-expanded'), 'false')
  assert.equal(first.textContent?.includes('Item 2'), false)
  assert.deepEqual(JSON.parse(localStorage.getItem(ASSIGNMENTS_COLLAPSED_GROUPS_STORAGE_KEY) ?? 'null'), ['done'])

  const revisit = await render(t, 'move')
  assert.ok(toggle(revisit, 'Expand Done'), 'Done is still collapsed in Next move')
  assert.equal(revisit.textContent?.includes('Item 2'), false)
  assert.ok(toggle(revisit, 'Collapse In progress'), 'other groups are still open')

  const byState = await render(t, 'state')
  assert.ok(toggle(byState, 'Collapse Done'), 'State has its own Done group, still open')
  await click(toggle(byState, 'Collapse Done')!)
  assert.deepEqual(JSON.parse(localStorage.getItem(ASSIGNMENTS_COLLAPSED_GROUPS_STORAGE_KEY) ?? 'null'), ['done', 'Done'])

  await click(toggle(await render(t, 'move'), 'Expand Done')!)
  assert.deepEqual(JSON.parse(localStorage.getItem(ASSIGNMENTS_COLLAPSED_GROUPS_STORAGE_KEY) ?? 'null'), ['Done'])
})
