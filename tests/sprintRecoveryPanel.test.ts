import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import type { SprintForecast } from '../src/features/standup/utils/sprintForecast.ts'
import { buildRecovery, createEngine, hookSprint, nextSprint, team } from './sprintRecoveryScenario.ts'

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
  // The multiline comment field resizes itself on the next frame.
  requestAnimationFrame: (callback: (time: number) => void) => setTimeout(() => callback(Date.now()), 0),
  cancelAnimationFrame: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  IS_REACT_ACT_ENVIRONMENT: true,
})
const { createRoot } = await import('react-dom/client')
const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, ssr: { noExternal: [/^@stratakit\//] } })
after(async () => { await server.close(); dom.window.close() })
const { Root } = await server.ssrLoadModule('@stratakit/mui')
const { SprintRecoveryPanel } = await server.ssrLoadModule('/src/features/standup/components/SprintRecoveryPanel.tsx')
const { useSprintRecoveryActions } = await server.ssrLoadModule('/src/features/standup/hooks/useSprintRecoveryActions.ts')
const { getSprintRecovery } = await server.ssrLoadModule('/src/features/standup/utils/sprintRecoveryInput.ts')

const recovery = buildRecovery(getSprintRecovery)
const sprint = { ...hookSprint, startDate: '2026-10-12', finishDate: '2026-10-23' }
const forecast: SprintForecast = {
  status: 'ready',
  start: { complete: 10, inProgress: 30, notStarted: 60, total: 100 },
  current: { complete: 30, inProgress: 30, notStarted: 40, total: 100 },
  projected: { complete: 54, inProgress: 30, notStarted: 16, total: 100 },
  addedEffort: 25,
  removedEffort: 25,
}

type Options = { engine?: unknown; forecastFiltered?: boolean }

function Harness({ engine, forecastFiltered, onReveal, onClose }: Options & { onReveal: (ids: readonly number[]) => void; onClose: () => void }) {
  const actions = useSprintRecoveryActions({ engine, team, recovery, sprint: hookSprint, nextSprint, onRefresh: () => {} })
  return createElement(SprintRecoveryPanel, { recovery, actions, forecast, sprint, forecastFiltered: Boolean(forecastFiltered), onReveal, onClose })
}

async function setup(t: TestContext, { engine = createEngine().engine, forecastFiltered = false }: Options = {}) {
  dom.window.localStorage.clear()
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  const revealed: Array<readonly number[]> = []
  const closed = { count: 0 }
  await act(async () => root.render(createElement(Root, null, createElement(Harness, {
    engine, forecastFiltered, onReveal: (ids) => { revealed.push(ids) }, onClose: () => { closed.count++ },
  }))))
  return { host, revealed, closed }
}

const click = (element: Element) => act(async () => (element as HTMLElement).click())
const buttons = (root: ParentNode) => [...root.querySelectorAll('button')]
const button = (root: ParentNode, text: string | RegExp) => buttons(root).find((item) => typeof text === 'string' ? item.textContent?.trim() === text : text.test(item.textContent ?? ''))!
const leverButton = (host: Element, title: string) => button(host, new RegExp(title))
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
const text = (root: ParentNode) => root.textContent ?? ''

test('the panel names the sprint, shows where it stands and opens the first lever that has something to do', async (t) => {
  const { host } = await setup(t)
  const panel = host.querySelector('aside')!
  assert.equal(panel.getAttribute('aria-labelledby'), 'sprint-recovery-title')
  assert.equal(panel.querySelector('#sprint-recovery-title')!.textContent, 'Get S1 back on track')
  assert.equal(panel.querySelector('[role="img"]')!.getAttribute('aria-label'), 'Projected to finish 54% of the sprint scope.')

  const subs = {
    finish: '2 pull requests to move along',
    stalled: '1 blocked · 0 stalled',
    assign: '1 ready to hand out',
    trim: '1 item · 3 pts could move to S2',
  }
  for (const [lever, sub] of Object.entries(subs)) assert.match(text(panel), new RegExp(sub), lever)

  assert.equal(leverButton(host, 'Finish what’s nearly done').getAttribute('aria-expanded'), 'true')
  assert.equal(leverButton(host, 'Blocked or stalled').getAttribute('aria-expanded'), 'false')
  assert.ok(panel.querySelector('[aria-label="Snooze 1"]'), 'the open lever lists its ideas')
  assert.equal(panel.querySelector('[aria-label="Snooze 2"]'), null, 'a closed lever does not')
  assert.doesNotMatch(text(panel), /Suggestion \d of/, 'Walk through is only shown once started')
})

test('the panel says when the forecast follows the Development filters', async (t) => {
  const plain = await setup(t)
  assert.doesNotMatch(text(plain.host), /follows the Development filters/)
  const filtered = await setup(t, { forecastFiltered: true })
  assert.match(text(filtered.host), /The forecast follows the Development filters; the suggestions look at the whole sprint\./)
})

test('an idea’s Show on board reveals its item, and the close button reports back to the page', async (t) => {
  const { host, revealed, closed } = await setup(t)
  // The idea's own row is the nearest ancestor of its Snooze button that also holds a Show on board button.
  let row: Element | null = host.querySelector('[aria-label="Snooze 1"]')
  while (row && !buttons(row).some((item) => item.textContent === 'Show on board')) row = row.parentElement
  await click(button(row!, 'Show on board'))
  assert.deepEqual(revealed, [[1]])

  await click(host.querySelector('[aria-label="Close recovery panel"]')!)
  assert.equal(closed.count, 1)
})

test('the numbers under the meter reveal the items they count', async (t) => {
  const { host, revealed } = await setup(t)
  const notStartedRow = [...host.querySelectorAll('h3')][0].closest('section')!
  const reveal = (label: RegExp) => {
    const row = [...notStartedRow.querySelectorAll('div')].find((box) => label.test(box.textContent ?? '') && box.querySelector(':scope > button'))!
    return click(row.querySelector(':scope > button')!)
  }
  await reveal(/pts not started/)
  await reveal(/pts blocked/)
  assert.deepEqual(revealed, [[3], [2]])
})

test('snoozing an idea hides it, counts it, and Bring back restores it', async (t) => {
  const { host } = await setup(t)
  await click(leverButton(host, 'Blocked or stalled'))
  await click(host.querySelector('[aria-label="Snooze 2"]')!)

  assert.equal(host.querySelector('[aria-label="Snooze 2"]'), null)
  assert.match(text(host), /Nothing blocked or stalled for long · 1 snoozed/)

  await click(button(host, 'Show'))
  assert.match(text(host), /Item 2/)
  await click(button(host, 'Bring back'))
  assert.match(text(host), /1 blocked · 0 stalled/)
  assert.ok(host.querySelector('[aria-label="Snooze 2"]'))
  assert.match(text(host), /Nothing snoozed/)
})

test('Walk through opens from the panel, steps through every suggestion and goes back to the list', async (t) => {
  const { host } = await setup(t)
  await click(button(host, 'Walk through'))
  const step = () => host.querySelector('section[aria-label^="Suggestion"]')!
  assert.equal(step().getAttribute('aria-label'), 'Suggestion 1 of 5')
  assert.equal(button(host, 'Walk through'), undefined, 'it is not offered while walking')
  assert.equal(button(host, 'Previous').disabled, true)
  assert.equal(host.querySelector('[aria-label="Snooze 1"]') !== null, true, 'the first suggestion is a finish idea')

  await click(button(host, 'Next'))
  assert.equal(step().getAttribute('aria-label'), 'Suggestion 2 of 5')
  assert.equal(button(host, 'Previous').disabled, false)

  await click(button(host, 'Back to the list'))
  assert.equal(host.querySelector('section[aria-label^="Suggestion"]'), null)
  assert.ok(button(host, 'Walk through'))
})

test('ticking scope to move shows its effect on the forecast, and Clear takes it back', async (t) => {
  const { host } = await setup(t)
  await click(leverButton(host, 'Trim scope'))
  const tick = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!
  assert.equal(tick.checked, false)
  assert.match(text(host), /Nothing changes until you confirm/)

  await click(tick)
  assert.equal(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked, true)
  assert.match(text(host), /1 item · 3 pts → S2/)
  assert.match(text(host), /Forecast 54% → 56%/)
  assert.match(text(host), /Moving 1 item \(3 pts\) lifts it to 56% · still at risk\./)
  assert.equal(host.querySelector('[role="img"]')!.getAttribute('aria-label'), 'Projected to finish 54% of the sprint scope. With the selected items moved: 56%.')

  await click(button(host, 'Clear'))
  assert.equal(host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.checked, false)
  assert.doesNotMatch(text(host), /→ S2/)
  assert.equal(host.querySelector('[role="img"]')!.getAttribute('aria-label'), 'Projected to finish 54% of the sprint scope.')
})

test('moving ticked items asks first, then changes only the iteration path and offers Undo', async (t) => {
  const { engine, updates } = createEngine()
  const { host } = await setup(t, { engine })
  await click(leverButton(host, 'Trim scope'))
  await click(host.querySelector('input[type="checkbox"]')!)
  await click(button(host, 'Review & move…'))

  const confirm = dialog()!
  assert.ok(confirm)
  assert.match(text(confirm), /Move 1 item to S2\?/)
  assert.match(text(confirm), /Only the Iteration Path changes\./)
  assert.match(text(confirm), /Item 2/)
  assert.match(text(confirm), /Forecast 54% → 56%/)
  assert.deepEqual(updates, [], 'nothing is written before the confirmation')

  await click(button(confirm, 'Move 1 item'))
  assert.equal(updates.length, 1)
  assert.equal(updates[0].id, 2)
  assert.deepEqual(updates[0].changes, { iterationPath: 'Project\\S2' })
  assert.equal(dialog(), null)
  assert.doesNotMatch(text(host), /→ S2/, 'the tray clears once the items moved')
  assert.match(text(host), /Moved 1 item to S2/)
  assert.ok(button(host, 'Undo'))
})

test('a refused move stays open, says how many moved, and keeps the ticks', async (t) => {
  const { engine, updates } = createEngine({ failUpdate: new Error('The iteration is closed.') })
  const { host } = await setup(t, { engine })
  await click(leverButton(host, 'Trim scope'))
  await click(host.querySelector('input[type="checkbox"]')!)
  await click(button(host, 'Review & move…'))
  await click(button(dialog()!, 'Move 1 item'))

  assert.ok(updates.length >= 1)
  assert.match(text(dialog()!), /0 of 1 moved\./)
  assert.match(text(dialog()!), /The iteration is closed\./)
  assert.equal(button(dialog()!, 'Move 1 item'), undefined)
  assert.match(text(host), /1 item · 3 pts → S2/)
})

test('mentioning a teammate on a pull request needing review is editable and posts only on confirmation', async (t) => {
  const { engine, comments } = createEngine()
  const { host } = await setup(t, { engine })
  const mention = button(host, /^Mention Casey/)
  assert.ok(mention, 'the person who hasn’t voted yet and isn’t out is offered')
  assert.match(text(host), /Alex’s pull request/)

  await click(mention)
  const form = dialog()!
  assert.match(text(form), /Mention someone on the pull request\?/)
  assert.match(text(form), /PR 40/)
  assert.equal(form.querySelector<HTMLTextAreaElement>('textarea')!.value, '@Casey, this PR is waiting on a review. Can you prioritize it?')
  assert.match(text(form), /Notifies Casey\./)
  assert.deepEqual(comments, [])

  await click(button(form, 'Post comment'))
  assert.deepEqual(comments, [{ id: 40, content: '@<casey-id>, this PR is waiting on a review. Can you prioritize it?' }])
  assert.equal(dialog(), null)
  assert.match(text(host), /Mentioned Casey/)
})

test('a mention that drops the @name says nobody would be notified', async (t) => {
  const { host } = await setup(t)
  await click(button(host, /^Mention Casey/))
  const field = dialog()!.querySelector<HTMLTextAreaElement>('textarea')!
  const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, 'value')!.set!
  await act(async () => {
    setValue.call(field, 'Please take a look.')
    field.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  assert.match(text(dialog()!), /No @Casey in the text, so nobody would be notified\./)
})
