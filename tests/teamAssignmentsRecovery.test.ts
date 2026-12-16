import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { act, createElement, type ComponentProps } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import type { SprintDaysOffChange } from '../src/ado/types.ts'
import { alex, billy, buildRecovery, casey, createEngine, hookSprint, items, nextSprint, team, today } from './sprintRecoveryScenario.ts'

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
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  requestAnimationFrame: (callback: (time: number) => void) => setTimeout(() => callback(Date.now()), 0),
  cancelAnimationFrame: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const { createRoot } = await import('react-dom/client')
const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, ssr: { noExternal: [/^@stratakit\//] } })
after(async () => { await server.close(); dom.window.close() })
const { Root } = await server.ssrLoadModule('@stratakit/mui')
const { TeamAssignmentsPage } = await server.ssrLoadModule('/src/features/standup/pages/TeamAssignmentsPage.tsx')
const { useSprintRecoveryActions } = await server.ssrLoadModule('/src/features/standup/hooks/useSprintRecoveryActions.ts')
const { getSprintRecovery } = await server.ssrLoadModule('/src/features/standup/utils/sprintRecoveryInput.ts')
type PageProps = ComponentProps<typeof import('../src/features/standup/pages/TeamAssignmentsPage.tsx').TeamAssignmentsPage>

const noop = () => {}
const recovery = buildRecovery(getSprintRecovery) as never
const iterationWindow = {
  current: { ...hookSprint, startDate: '2026-10-12', finishDate: '2026-10-23' },
  next: { ...nextSprint, startDate: '2026-10-26', finishDate: '2026-11-06' },
}
const atRisk = {
  status: 'ready',
  start: { complete: 10, inProgress: 30, notStarted: 60, total: 100 },
  current: { complete: 30, inProgress: 30, notStarted: 40, total: 100 },
  projected: { complete: 54, inProgress: 30, notStarted: 16, total: 100 },
  addedEffort: 25,
  removedEffort: 25,
} as const
const onTrack = { ...atRisk, projected: { complete: 95, inProgress: 5, notStarted: 0, total: 100 } } as const

const baseProps: PageProps = {
  patConfigured: true, colorScheme: 'light', queryEngine: null,
  quickFilterInput: '', onQuickFilterInputChange: noop, onQuickFilterClear: noop, quickFilterInputRef: { current: null },
  selectedMemberFilter: '', memberFilterOptions: [], onMemberFilterChange: noop,
  teamOptions: [{ id: team.id, displayName: 'Team', orgName: 'org', projectName: 'Project', areaPath: '', iterationPath: '', teamName: 'Team', repoName: '' }],
  selectedTeamId: team.id, onTeamChange: noop, teamManagementUrl: '', onRefresh: noop, isTeamDataLoading: false,
  membersError: null, workItemsError: null, pullRequestBoardItemsError: null, assigneesError: null, assigneesHistoryWarning: null,
  retryAssigneeHistory: noop,
  members: [alex, billy, casey].map((person, index) => ({ id: `m${index}`, displayName: person.displayName, uniqueName: person.uniqueName })),
  workItems: items as never,
  currentIterationName: 'S1',
  changeHighlightsByItemId: {}, effortFlowPoints: [], effortFlowLoading: false,
  sprintForecast: atRisk, sprintRecovery: recovery,
  workItemAssignees: Object.fromEntries(items.map((item) => [item.id, item.assignedTo
    ? { label: item.assignedTo.displayName, kind: 'team-member' }
    : { label: 'Unassigned', kind: 'unassigned' }])) as never,
  iterationWindow, iterationLoading: false,
  tagRules: [], onTagRulesChange: noop, cardHighlightOptions: { freshDays: 1, staleDays: 7 }, onCardHighlightOptionsChange: noop,
  projectWorkItemTypes: [], projectWorkItemTypesLoading: false, includeWorkItemTypes: [], onIncludeWorkItemTypesChange: noop,
  sprintFilter: { current: true, next: false, nextNext: false, iterationPaths: [] }, onSprintFilterChange: noop,
  hideUsersWithNoActivity: false, onHideUsersWithNoActivityChange: noop,
  hideUsersWithOnlyStaleDoneWork: false, onHideUsersWithOnlyStaleDoneWorkChange: noop,
  includeQaTestersInStandup: false, onIncludeQaTestersInStandupChange: noop,
  qaBuckets: [], qaTesters: [], qaBucketsLoading: false, qaBucketsError: null,
  teamIterations: [], teamIterationsLoading: false, teamIterationsError: null,
  journeysByItemId: {}, rolledOverItemIds: {},
}

function Page({ withActions = true, ...overrides }: Partial<PageProps> & { withActions?: boolean }) {
  const actions = useSprintRecoveryActions({ engine: createEngine().engine, team, recovery, sprint: hookSprint, nextSprint, onRefresh: noop })
  return createElement(TeamAssignmentsPage, { ...baseProps, ...overrides, sprintRecoveryActions: withActions ? actions : undefined })
}

async function setup(t: TestContext, initial: Partial<PageProps> & { withActions?: boolean } = {}) {
  dom.window.localStorage.clear()
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  const render = (props: Partial<PageProps> & { withActions?: boolean } = {}) =>
    act(async () => root.render(createElement(Root, null, createElement(Page, props))))
  await render(initial)
  return { host, render }
}

const click = (element: Element) => act(async () => (element as HTMLElement).click())
const panel = (host: Element) => host.querySelector('aside[aria-labelledby="sprint-recovery-title"]')
const forecastChip = (host: Element) => host.querySelector<HTMLElement>('[aria-label$="Sprint forecast"]')!
const ideasLink = () => [...dom.window.document.querySelectorAll('[role="dialog"] button')]
  .find((button) => button.textContent?.includes('to get back on track')) as HTMLElement | undefined

async function openFromPopover(host: Element) {
  await click(forecastChip(host))
  const link = ideasLink()
  assert.ok(link, 'the popover offers the ideas')
  await click(link)
}

test('the At risk popover is the way in: it counts the ideas and opens the panel beside the board', async (t) => {
  const { host } = await setup(t)
  assert.equal(panel(host), null, 'the panel is not open until asked for')
  assert.ok(host.querySelector('[data-card-id="4"]'), 'the board is showing')

  await click(forecastChip(host))
  assert.equal(ideasLink()!.textContent, '5 ideas to get back on track')
  await click(ideasLink()!)

  assert.ok(panel(host), 'the panel opens')
  assert.ok(host.querySelector('[data-card-id="4"]'), 'beside the board, which stays')
  assert.equal(panel(host)!.querySelector('h2')!.textContent, 'Get S1 back on track')
  await click(forecastChip(host))
  assert.equal(ideasLink(), undefined, 'the link is not offered while the panel is open')
})

test('closing the panel puts the popover link back', async (t) => {
  const { host } = await setup(t)
  await openFromPopover(host)
  await click(host.querySelector('[aria-label="Close recovery panel"]')!)
  assert.equal(panel(host), null)
  await click(forecastChip(host))
  assert.ok(ideasLink())
})

test('nothing is offered when the sprint is on track', async (t) => {
  const { host } = await setup(t, { sprintForecast: onTrack })
  await click(forecastChip(host))
  assert.ok(dom.window.document.querySelector('[role="dialog"]'), 'the forecast popover itself still opens')
  assert.equal(ideasLink(), undefined)
})

test('nothing is offered without the actions behind it', async (t) => {
  const { host } = await setup(t, { withActions: false })
  await click(forecastChip(host))
  assert.ok(dom.window.document.querySelector('[role="dialog"]'))
  assert.equal(ideasLink(), undefined)
  assert.equal(panel(host), null)
})

test('Show on board outlines the card on the board', async (t) => {
  const { host } = await setup(t)
  await openFromPopover(host)
  assert.equal(host.querySelector<HTMLElement>('[data-card-id="4"]')!.style.outline, '')
  let row: Element | null = panel(host)!.querySelector('[aria-label="Snooze 4"]')
  while (row && ![...row.querySelectorAll('button')].some((button) => button.textContent === 'Show on board')) row = row.parentElement
  await click([...row!.querySelectorAll('button')].find((button) => button.textContent === 'Show on board')!)
  assert.match(host.querySelector<HTMLElement>('[data-card-id="4"]')!.style.outline, /2px solid/)
})

test('the panel rides out a background reload, goes while the forecast or board is unavailable, and returns with them', async (t) => {
  const { host, render } = await setup(t)
  await openFromPopover(host)

  await render({ sprintForecast: { status: 'loading' } })
  assert.ok(panel(host), 'it keeps the last forecast while reloading')
  assert.match(panel(host)!.textContent!, /Projected to finish 54% of scope/)

  await render({ sprintForecast: { status: 'unavailable', reason: 'Work-item history could not be loaded. Refresh to retry.' } })
  assert.equal(panel(host), null, 'without a forecast there is nothing to measure suggestions against')
  await render()
  assert.ok(panel(host), 'it was only hidden; the forecast coming back shows it again')

  await render({ workItemsError: 'Work items failed' })
  assert.equal(panel(host), null, 'board errors take it away')
})

test('the forecast follows the Development filters and the panel says so', async (t) => {
  const { host, render } = await setup(t)
  await render({ forecastFiltered: true })
  await openFromPopover(host)
  assert.match(panel(host)!.textContent!, /The forecast follows the Development filters/)
})

async function openCalendar(t: TestContext, save: (change: SprintDaysOffChange) => Promise<void>) {
  t.mock.timers.enable({ apis: ['Date'], now: today.getTime() })
  const props: Partial<PageProps> = {
    teamIterations: [
      { ...iterationWindow.current, id: 's1', path: hookSprint.fullName, timeFrame: 'current' },
      { ...iterationWindow.next, id: 's2', path: nextSprint.fullName, timeFrame: 'future' },
    ],
    queryEngine: {
      getCurrentUser: async () => baseProps.members[0],
      getTeamMembers: async () => baseProps.members,
      getSprintDaysOffForCalendar: async (_team, sprint) => ({
        teamDays: [],
        members: baseProps.members.map((identity) => ({
          identity, days: identity.id === 'm1' && sprint.id === 's1' ? ['2026-10-19'] : [],
        })),
      }),
      updateSprintDaysOff: (_team, _sprint, change) => save(change),
    },
  }
  const { host, render } = await setup(t, props)
  await click(host.querySelector('[aria-label^="Open team calendar"]')!)
  const form = () => document.querySelector<HTMLFormElement>('[role="dialog"] form')!
  const submit = () => form().querySelector<HTMLButtonElement>('button[type="submit"]')!
  return { props, render, form, submit }
}

const setNativeValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!
async function typeInto(input: HTMLInputElement, value: string) {
  await act(async () => input.focus())
  await act(async () => {
    setNativeValue.call(input, value)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
}

test('search invalidates the old recipient and an absence shortcut only prepares a removal', async (t) => {
  const writes: SprintDaysOffChange[] = []
  const { form, submit } = await openCalendar(t, async (change) => { writes.push(change) })
  const picker = form().querySelector<HTMLInputElement>('[role="combobox"]')!
  assert.equal(submit().disabled, false)
  await typeInto(picker, 'B')
  assert.equal(picker.value, 'B', 'the first character survives replacing the signed-in person')
  assert.equal(submit().disabled, true, 'unconfirmed search text cannot save for the previous person')
  await click(document.querySelector('[role="option"]')!)
  assert.equal(picker.value, billy.displayName)
  assert.equal(submit().disabled, true, 'Billy is already off')
  await click(document.querySelector(`[aria-label="Edit time off for ${billy.displayName}"]`)!)
  assert.deepEqual(writes, [])
  await click(submit())
  assert.deepEqual(writes, [{
    action: 'remove', target: { kind: 'member', memberId: 'm1' }, startDate: '2026-10-19', finishDate: '2026-10-19',
  }])
})

test('the editor follows week navigation and keeps only the failed sprint to retry across a board refresh', async (t) => {
  const writes: string[] = []
  const { props, render, form, submit } = await openCalendar(t, async (change) => {
    writes.push(change.startDate)
    if (writes.length === 2) throw new Error('Save failed')
  })
  await click(document.querySelector('[aria-label="Next week"]')!)
  await click([...form().querySelectorAll('button')].find((button) => button.textContent === 'Use date range')!)
  const dates = () => [...form().querySelectorAll<HTMLInputElement>('input[type="date"]')].map((input) => input.value)
  assert.deepEqual(dates(), ['2026-10-26', '2026-10-26'])
  await typeInto(form().querySelector('input[name="from"]')!, '2026-10-23')
  await click(submit())
  assert.deepEqual(writes, ['2026-10-23', '2026-10-26'])

  await render({ ...props, teamIterationsLoading: true, teamIterations: [] })
  assert.ok(form(), 'loading fresh sprint metadata must not unmount the editor')
  await render(props)
  assert.deepEqual(dates(), ['2026-10-23', '2026-10-26'])
  assert.match(form().textContent!, /S2: Save failed/)
  await click(submit())
  assert.deepEqual(writes, ['2026-10-23', '2026-10-26', '2026-10-26'])
})
