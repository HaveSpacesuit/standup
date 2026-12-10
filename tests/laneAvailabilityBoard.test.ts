import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'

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
const { KanbanBoard } = await server.ssrLoadModule('/src/features/standup/components/KanbanBoard.tsx')

const alex = { displayName: 'Alex Example', uniqueName: 'alex@example.invalid' }
const billy = { displayName: 'Billy Chen', uniqueName: 'billy@example.invalid' }
const casey = { displayName: 'Casey Ng', uniqueName: 'casey@example.invalid' }
const card = (id: number, status: string, assignedTo?: typeof alex) => ({
  id, title: `Card ${id}`, state: status, status, workItemType: 'Product Backlog Item', effort: 3, sprintName: 'S1', iterationPath: 'Project\\S1', assignedTo,
})
const items = [card(1, 'Active', alex), card(2, 'Active', billy), card(3, 'New', billy), card(4, 'Done', casey), card(5, 'New')]
const assignees = Object.fromEntries(items.map((item) => [item.id, item.assignedTo
  ? { kind: 'team-member', label: item.assignedTo.displayName }
  : { kind: 'unassigned', label: 'Unassigned' }]))
const laneAvailability = new Map([
  ['alex example', { key: 'alex example', label: 'has-room', daysOff: 'Out Thu' }],
  ['billy chen', { key: 'billy chen', label: 'full-plate', daysOff: null }],
  ['casey ng', { key: 'casey ng', label: 'wrapping-up', daysOff: null }],
])

async function renderBoard(t: TestContext, props: Record<string, unknown> = {}) {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  await act(async () => root.render(createElement(Root, null, createElement(KanbanBoard, {
    patConfigured: true, isLoading: false, membersError: null, workItemsError: null, assigneesError: null,
    members: [alex, billy, casey], selectedMemberFilter: '', workItems: items, currentIterationName: 'S1',
    changeHighlightsByItemId: {}, rolledOverItemIds: {}, workItemAssignees: assignees, laneAvailability,
    ...props,
  }))))
  return host
}

const lanes = (host: Element) => [...host.querySelectorAll('[data-lane]')].map((head) => ({
  lane: head.getAttribute('data-lane'),
  emphasis: head.getAttribute('data-lane-emphasis'),
  notes: [...head.querySelectorAll('ul[aria-label="Availability"] li')].map((note) => note.textContent?.split(':')[0]),
}))
const facet = (host: Element, key: string) => host.querySelector<HTMLElement>(`[data-attention-facet="${key}"]`)!
const toggle = (host: Element, key: string) => facet(host, key).querySelector('[aria-pressed]')!

test('availability shows under each developer without any facet on, and the lanes are never hidden', async (t) => {
  const host = await renderBoard(t)

  assert.deepEqual(lanes(host), [
    { lane: 'alex example', emphasis: null, notes: ['Out Thu', 'Has room'] },
    { lane: 'billy chen', emphasis: null, notes: ['Full plate'] },
    { lane: 'casey ng', emphasis: null, notes: ['Wrapping up'] },
    { lane: '__unassigned__', emphasis: null, notes: [] },
  ])
})

test('Can take work and Full plate count developers, and picking one highlights lanes in place', async (t) => {
  const host = await renderBoard(t)
  assert.equal(toggle(host, 'room').getAttribute('aria-label'), 'Can take work, 2 developers')
  assert.equal(toggle(host, 'full').getAttribute('aria-label'), 'Full plate, 1 developer')

  await act(async () => facet(host, 'room').click())
  assert.equal(toggle(host, 'room').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(lanes(host).map(({ lane, emphasis }) => [lane, emphasis]), [
    ['alex example', 'match'], ['billy chen', 'dim'], ['casey ng', 'match'], ['__unassigned__', 'dim'],
  ])
  assert.equal(host.querySelector('[role="status"]')?.textContent, '2 of 3 developers highlighted · Can take work')
  assert.equal(host.querySelectorAll('[data-development-card]').length, items.length, 'no card is hidden')
  assert.equal(host.querySelector('[data-development-card][data-emphasis]'), null, 'lane facets leave the cards alone')

  await act(async () => facet(host, 'full').click())
  assert.deepEqual(lanes(host).map(({ lane, emphasis }) => [lane, emphasis]), [
    ['alex example', 'dim'], ['billy chen', 'match'], ['casey ng', 'dim'], ['__unassigned__', 'dim'],
  ])
  assert.equal(host.querySelector('[role="status"]')?.textContent, '1 of 3 developers highlighted · Full plate')

  await act(async () => facet(host, 'full').click())
  assert.ok(lanes(host).every((lane) => lane.emphasis === null))
})

test('card facets and lane facets are one choice', async (t) => {
  const host = await renderBoard(t, { workItems: [card(1, 'Blocked', alex), ...items.slice(1)] })

  await act(async () => facet(host, 'room').click())
  await act(async () => facet(host, 'blocked').click())
  assert.equal(toggle(host, 'room').getAttribute('aria-pressed'), 'false')
  assert.equal(toggle(host, 'blocked').getAttribute('aria-pressed'), 'true')
  assert.ok(lanes(host).every((lane) => lane.emphasis === null), 'lanes are no longer picked out')
  assert.ok(host.querySelector('[data-development-card][data-emphasis="match"]'))
})

test('without a plan there are no lane labels or lane facets', async (t) => {
  const host = await renderBoard(t, { laneAvailability: undefined })

  assert.equal(host.querySelector('ul[aria-label="Availability"]'), null)
  assert.equal(host.querySelector('[data-attention-facet="room"]'), null)
  assert.equal(host.querySelector('[data-attention-facet="full"]'), null)
  assert.ok(host.querySelector('[data-attention-facet="blocked"]'))
})

test('the Sprint lens keeps lane facets out', async (t) => {
  const host = await renderBoard(t, { lens: 'sprint' })

  assert.equal(host.querySelector('ul[aria-label="Availability"]'), null)
  assert.equal(host.querySelector('[data-attention-facet="room"]'), null)
})

test('a lane facet lapses when the plan goes away', async (t) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  const board = (plan: unknown) => createElement(Root, null, createElement(KanbanBoard, {
    patConfigured: true, isLoading: false, membersError: null, workItemsError: null, assigneesError: null,
    members: [alex, billy, casey], selectedMemberFilter: '', workItems: items, currentIterationName: 'S1',
    changeHighlightsByItemId: {}, rolledOverItemIds: {}, workItemAssignees: assignees, laneAvailability: plan,
  }))

  await act(async () => root.render(board(laneAvailability)))
  await act(async () => facet(host, 'room').click())
  assert.ok(lanes(host).some((lane) => lane.emphasis === 'match'))

  await act(async () => root.render(board(undefined)))
  assert.ok(lanes(host).every((lane) => lane.emphasis === null))
  assert.equal(host.querySelector('[role="status"]')?.textContent, '')
})

test('revealing a card opens the lane that hides it and outlines it; only a new request does so', async (t) => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  const board = (revealRequest: { itemIds: number[]; nonce: number } | null) => createElement(Root, null, createElement(KanbanBoard, {
    patConfigured: true, isLoading: false, membersError: null, workItemsError: null, assigneesError: null,
    members: [alex, billy, casey], selectedMemberFilter: '', workItems: items, currentIterationName: 'S1',
    changeHighlightsByItemId: {}, rolledOverItemIds: {}, workItemAssignees: assignees, revealRequest,
  }))
  const billysCard = () => host.querySelector<HTMLElement>('[data-card-id="2"]')
  const collapseBilly = () => act(async () => host.querySelector<HTMLElement>('[aria-label="Collapse Billy Chen"]')!.click())

  await act(async () => root.render(board(null)))
  await collapseBilly()
  assert.equal(billysCard(), null, 'a collapsed lane shows no cards')

  await act(async () => root.render(board({ itemIds: [2], nonce: 1 })))
  assert.ok(billysCard(), 'the lane opens')
  assert.match(billysCard()!.style.outline, /2px solid/)

  await collapseBilly()
  await act(async () => root.render(board({ itemIds: [2], nonce: 1 })))
  assert.equal(billysCard(), null, 'the same request does not reopen what was closed since')

  await act(async () => root.render(board({ itemIds: [2], nonce: 2 })))
  assert.ok(billysCard())
})
