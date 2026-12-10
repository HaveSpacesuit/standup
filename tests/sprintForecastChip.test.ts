import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'
import type { SprintForecast } from '../src/features/standup/utils/sprintForecast.ts'

const dom = new JSDOM('<!doctype html><html><body></body></html>')
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Document: dom.window.Document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  ShadowRoot: dom.window.ShadowRoot,
  MutationObserver: dom.window.MutationObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
})
dom.window.HTMLElement.prototype.getBoundingClientRect = () => ({
  x: 16, y: 400, top: 400, left: 16, right: 216, bottom: 424, width: 200, height: 24,
  toJSON: () => ({}),
})
const { createRoot } = await import('react-dom/client')
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
  ssr: { noExternal: [/^@stratakit\//] },
})
after(async () => {
  await server.close()
  dom.window.close()
})
const { Root } = await server.ssrLoadModule('@stratakit/mui')
const { SprintForecastChip } = await server.ssrLoadModule('/src/features/standup/components/SprintForecastChip.tsx')

const ready: SprintForecast = {
  status: 'ready',
  start: { complete: 10, inProgress: 30, notStarted: 60, total: 100 },
  current: { complete: 30, inProgress: 30, notStarted: 40, total: 100 },
  projected: { complete: 54, inProgress: 30, notStarted: 16, total: 100 },
  addedEffort: 25,
  removedEffort: 25,
  elapsedWorkingDays: 7,
}

async function setup(t: TestContext, forecast: SprintForecast, recoveryIdeas?: { count: number; onOpen: () => void } | null) {
  const progress = { status: 'active', day: 8, totalDays: 15, daysLeft: 8 } as const
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const root = createRoot(host)
  t.after(async () => {
    await act(async () => root.unmount())
    host.remove()
  })
  await act(async () => root.render(createElement(Root, null, createElement(SprintForecastChip, { forecast, recoveryIdeas, sprintName: 'Sprint 18', progress }))))
  const trigger = host.querySelector('button')!
  assert.ok(trigger)
  return trigger
}

test('focus opens an accessible forecast summary without moving focus; Escape dismisses it', async (t) => {
  const trigger = await setup(t, ready)
  assert.equal(trigger.getAttribute('aria-label'), 'At risk · 54% projected. Sprint forecast')
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(trigger.getAttribute('aria-haspopup'), 'dialog')
  await act(async () => trigger.focus())
  assert.equal(trigger.getAttribute('aria-expanded'), 'true')
  assert.equal(dom.window.document.activeElement, trigger)

  const dialog = dom.window.document.querySelector('[role="dialog"]')!
  assert.ok(dialog)
  assert.equal(dialog.id, trigger.getAttribute('aria-controls'))
  assert.equal(dom.window.document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent, 'Sprint 18 forecast')
  assert.match(dialog.textContent!, /Day 8 of 15/)
  assert.match(dialog.textContent!, /54%of scope projected to finish · At risk/)
  assert.deepEqual([...dialog.querySelectorAll('[role="img"]')].map((bar) => bar.getAttribute('aria-label')), [
    'Start: 100 pts committed. 10 done, 30 in progress, 60 not started.',
    'Now: 100 pts in scope. 30 done, 30 in progress, 40 not started.',
    'Projected: 54 pts of 100 pts done by sprint end.',
  ])
  assert.deepEqual([...dialog.querySelectorAll('li')].map((item) => item.textContent), ['Done 30', 'In progress 30', 'Not started 40'])
  assert.match(dialog.textContent!, /100 pts in scope = 100 committed \+ 25 added − 25 moved out\. Pace so far: 20 pts done in 7 working days\./)
  assert.equal(dialog.querySelector('table'), null)
  await act(async () => trigger.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
  assert.equal(dom.window.document.activeElement, trigger)
})

test('At risk forecast offers the recovery ideas link, which closes the popover and opens the panel', async (t) => {
  let opened = 0
  const trigger = await setup(t, ready, { count: 5, onOpen: () => { opened += 1 } })
  await act(async () => trigger.click())
  const link = [...dom.window.document.querySelectorAll('[role="dialog"] button')]
    .find((button) => button.textContent?.includes('ideas to get back on track'))!
  assert.ok(link)
  assert.equal(link.textContent, '5 ideas to get back on track')
  await act(async () => (link as HTMLElement).click())
  assert.equal(opened, 1)
  assert.equal(trigger.getAttribute('aria-expanded'), 'false')
})

test('recovery ideas link uses the singular for one idea', async (t) => {
  const trigger = await setup(t, ready, { count: 1, onOpen: () => {} })
  await act(async () => trigger.click())
  assert.match(dom.window.document.querySelector('[role="dialog"]')!.textContent!, /1 idea to get back on track/)
})

test('recovery ideas link is hidden when the sprint is not At risk', async (t) => {
  const onTrack: SprintForecast = { ...ready, projected: { complete: 95, inProgress: 5, notStarted: 0, total: 100 } }
  const trigger = await setup(t, onTrack, { count: 5, onOpen: () => {} })
  await act(async () => trigger.click())
  assert.equal(dom.window.document.querySelector('[role="dialog"]')!.textContent!.includes('get back on track'), false)
})

test('recovery ideas link is hidden when no link is provided', async (t) => {
  const trigger = await setup(t, ready, null)
  await act(async () => trigger.click())
  assert.equal(dom.window.document.querySelector('[role="dialog"]')!.textContent!.includes('get back on track'), false)
})

for (const forecast of [
  { status: 'loading' },
  { status: 'unavailable', reason: 'Work-item history could not be loaded. Refresh to retry.' },
] satisfies SprintForecast[]) {
  test(`click exposes ${forecast.status} state without a success-shaped table`, async (t) => {
    const trigger = await setup(t, forecast)
    assert.equal(trigger.getAttribute('aria-label'),
      `${forecast.status === 'loading' ? 'Forecast loading…' : 'Forecast unavailable'}. Sprint forecast`)
    await act(async () => trigger.click())
    const dialog = dom.window.document.querySelector('[role="dialog"]')!
    assert.ok(dialog)
    assert.equal(dialog.querySelector('table'), null)
    assert.equal(dialog.querySelector('[role="status"]')?.textContent,
      forecast.status === 'loading' ? 'Loading sprint history...' : forecast.reason)
  })
}
