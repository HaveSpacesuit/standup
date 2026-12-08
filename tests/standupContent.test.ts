import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { act, createElement } from 'react'
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'
import type { AppView } from '../src/features/standup/hooks/useAppNavigation.ts'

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
const storage = new Map<string, string>()
const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) },
})
const { createRoot } = await import('react-dom/client')
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
  ssr: { noExternal: [/^@stratakit\//] },
  plugins: [{
    name: 'standup-content-pages',
    enforce: 'pre',
    resolveId: (id) => /\/(TeamAssignmentsPage|QualityAssurancePage|BacklogPage)$/.test(id) ? `\0${id}` : undefined,
    load: (id) => {
      if (!id.startsWith('\0')) return
      const name = id.split('/').at(-1)
      return `export const ${name} = () => '${name}'`
    },
  }],
})
after(async () => {
  await server.close()
  dom.window.close()
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage)
  else Reflect.deleteProperty(globalThis, 'localStorage')
})
const { Root } = await server.ssrLoadModule('@stratakit/mui')
const { StandupContent } = await server.ssrLoadModule('/src/features/standup/components/StandupContent.tsx')
const { PipelinesPage } = await server.ssrLoadModule('/src/features/standup/pages/PipelinesPage.tsx')

test('Pipelines isolates saved watches from Tests, preserves display edits without refetching, and inspects failures on demand', async (t) => {
  const build = { id: 'ci', orgName: 'example', projectName: 'Web', definitionId: 7, name: 'Web CI', kind: 'build', stageName: '__all__' }
  const release = { ...build, id: 'release', projectName: 'Ops', name: 'Deploy', kind: 'release', stageName: 'QA', stageDefinitionId: 8 }
  const testStages = JSON.stringify([{ ...build, id: 'tests', stageName: 'E2E' }])
  const watchKey = 'standup:pipeline-run-watches'
  storage.set(watchKey, JSON.stringify([build, release]))
  storage.set('standup:test-pipelines', testStages)
  const historyRequests: string[] = []
  let detailRequests = 0
  let inaccessible = false
  const original = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input: URL, init?: RequestInit) => {
    const url = new URL(input)
    if (url.protocol !== 'https:') return original(input, init)
    if (url.pathname.endsWith('/definitions')) return Response.json({ value: [] })
    if (url.pathname.endsWith('/builds/4/timeline')) {
      detailRequests++
      return Response.json({ records: [{ id: 'stage', name: 'Package', result: 'failed', issues: [{ type: 'error', message: 'Missing manifest' }] }] })
    }
    historyRequests.push(url.pathname)
    if (url.pathname.endsWith('/deployments')) return Response.json({ value: ['succeeded', 'failed'].map((deploymentStatus, i) => ({
      id: i + 1, deploymentStatus, release: { id: 6 }, releaseEnvironment: { id: 3 }, lastModifiedOn: `2026-01-0${i + 1}T11:00:00Z`,
    })) })
    assert.equal(url.pathname, '/example/Web/_apis/build/builds')
    assert.equal(url.searchParams.has('minTime'), false, 'Pipelines never reads the saved test-stage history')
    if (inaccessible) return new Response(null, { status: 403 })
    return Response.json({ value: ['failed', 'canceled', 'partiallySucceeded'].map((result, i) => ({
      id: 4 + i, status: 'completed', result, finishTime: `2026-01-0${i + 1}T09:00:00Z`,
    })) })
  })
  const doc = dom.window.document
  const host = doc.createElement('div')
  doc.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove(); storage.clear() })
  const props = { pat: 'test-only', defaultOrg: 'example', defaultProject: 'Web' }
  const quickFilterInputRef = { current: null as HTMLInputElement | null }
  const render = (activeView: string) => act(async () => root.render(createElement(Root, null, createElement(StandupContent, {
    activeView, teamAssignmentsPageProps: { selectedTeamId: '' }, testsPageProps: props,
    pipelinesPageProps: { ...props, quickFilterInputRef },
  }))))
  await render('pipelines')
  const rows = () => [...host.querySelectorAll('tbody tr')]
  const names = () => rows().map((row) => row.querySelector('th a')?.textContent)
  const click = (node: Element | null | undefined) => act(async () => { assert.ok(node); (node as HTMLElement).click() })
  const options = () => click(host.querySelector('[aria-label="Pipeline options"]'))
  const dialog = () => doc.querySelector('[role="dialog"]')!
  const action = (label: string) => click([...dialog().querySelectorAll('button')].find((b) => b.textContent === label))
  assert.deepEqual(names(), ['Web CI', 'Deploy'], 'the failing watch stays where it was added')
  assert.deepEqual([...host.querySelectorAll('thead th')].map((th) => th.textContent), ['Pipeline / source', 'Last 10 results →', 'Latest result'])
  assert.match(rows()[0].textContent!, /Recovered · With warnings/)
  assert.match(rows()[1].textContent!, /First after 1 pass/)
  assert.equal(rows()[1].hasAttribute('data-failing'), true)
  assert.equal(rows()[0].querySelectorAll('td a').length, 2, 'no square for the cancellation')
  assert.equal(host.querySelector('aside'), null)
  assert.equal(host.querySelector('button[value="runs"]')?.getAttribute('aria-pressed'), 'true')
  assert.equal(detailRequests, 0)
  await click(host.querySelector('[aria-label="Failure details for Web CI"]'))
  assert.match(dialog().textContent!, /PackageMissing manifest/)
  assert.match(dialog().querySelector('a')!.href, /buildId=4/)
  await action('Close')
  assert.equal(detailRequests, 1)

  const move = () => click(dialog().querySelector('[aria-label="Move Deploy · QA up"]'))
  await options()
  await move()
  await action('Cancel')
  assert.deepEqual(names(), ['Web CI', 'Deploy'])
  await options()
  await move()
  assert.equal(doc.activeElement?.getAttribute('aria-label'), 'Move Deploy · QA down')
  const customName = 'Delivery to the QA environment'
  const input = dialog().querySelector<HTMLInputElement>('[aria-label="Custom name for Deploy · QA"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(input, customName)
    input.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await action('Save')
  assert.deepEqual(names(), [customName, 'Web CI'])
  assert.equal(historyRequests.length, 2, 'name and order do not invalidate histories')
  assert.deepEqual(JSON.parse(storage.get(watchKey)!).map((w: typeof build & { shortName?: string }) => [w.id, w.shortName]), [['release', customName], ['ci', undefined]])
  assert.equal(storage.get('standup:test-pipelines'), testStages)
  const filter = host.querySelector<HTMLInputElement>('[aria-label="Quick filter pipelines"]')!
  assert.equal(quickFilterInputRef.current === filter, true)
  const search = async (value: string) => {
    await act(async () => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(filter, value)
      filter.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
    })
  }
  await search('  dEplOy  ')
  assert.deepEqual(names(), [customName], 'the underlying definition name matches despite a custom name')
  assert.match(host.textContent!, /1 of 2 pipelines/)
  await render('development')
  await render('pipelines')
  assert.equal(filter.value, '  dEplOy  ', 'the filter is retained across navigation')
  assert.deepEqual(names(), [customName])
  await search('delivery')
  assert.deepEqual(names(), [customName], 'custom names match')
  await search('example')
  assert.deepEqual(names(), [customName, 'Web CI'], 'matching watches retain saved order')
  await search('WEB')
  assert.deepEqual(names(), ['Web CI'], 'project and definition text match case-insensitively')
  await search('release / qa')
  assert.deepEqual(names(), [customName], 'release stage text matches')
  await search('failed')
  assert.deepEqual(names(), [customName], 'latest result text matches')
  await search('no such pipeline')
  assert.deepEqual(names(), [])
  assert.match(host.textContent!, /No pipelines match the quick filter/)
  await click(host.querySelector('[aria-label="Clear quick filter"]'))
  assert.deepEqual(names(), [customName, 'Web CI'], 'clearing restores saved order')
  assert.equal(historyRequests.length, 2, 'filtering never requests history')
  assert.equal(storage.get('standup:test-pipelines'), testStages)
  inaccessible = true
  await click(host.querySelector('button[aria-label="Refresh"]'))
  assert.match(rows()[1].textContent!, /Could not check:.*Last known: Passed/)
  assert.doesNotMatch(rows()[0].textContent!, /Last known|Could not check/)
  await search('passed')
  assert.deepEqual(names(), ['Web CI'], 'last-known results remain searchable when a refresh fails')
  await search('could not check')
  assert.deepEqual(names(), ['Web CI'], 'failed lookups are searchable')
})

test('Runs and Calendar show the deployment as healthy and distinguish pending from rejected promotion', async (t) => {
  const date = (month: number, day: number) => new Date(2026, month - 1, day, 12)
  t.mock.method(Date, 'now', () => date(12, 8).getTime())
  storage.set('standup:pipeline-run-watches', JSON.stringify([{ id: 'release', orgName: 'org', projectName: 'Example',
    kind: 'release', name: 'Web release', stageName: 'QA', definitionId: 7, stageDefinitionId: 8 }]))
  const original = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input: URL, init?: RequestInit) => {
    const url = new URL(input)
    if (url.protocol !== 'https:') return original(input, init)
    assert.ok(url.pathname.endsWith('/deployments'), 'approval reporting uses only the deployments list')
    return Response.json({ value: ['rejected', 'pending'].map((status, i) => ({
      id: i + 1, release: { id: i + 1 }, releaseEnvironment: { id: 8 }, attempt: 1, lastModifiedOn: date(12, 8).toISOString(),
      deploymentStatus: i ? 'inProgress' : 'failed', operationStatus: status,
      postDeployApprovals: [{ status, createdOn: date(i ? 12 : 11, 7).toISOString(), attempt: 1 }],
    })) })
  })
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove(); storage.clear() })
  await act(async () => root.render(createElement(Root, null, createElement(PipelinesPage,
    { pat: 'fixture-only', quickFilterInputRef: { current: null }, defaultOrg: 'org', defaultProject: 'Example' }))))
  assert.equal(host.querySelector('tbody tr')!.hasAttribute('data-failing'), false)
  assert.match(host.querySelector('tbody td:last-child')!.textContent!, /Passed.*Pending approval/)
  const links = [...host.querySelectorAll('tbody td a')].map((a) => a.getAttribute('aria-label'))
  assert.match(links[0]!, /Passed · Post-deployment approval rejected/)
  assert.match(links[1]!, /Passed · Pending approval/)
  const click = (node: Element | undefined | null) => act(async () => { assert.ok(node); (node as HTMLElement).click() })
  await click(host.querySelector('button[value="calendar"]'))
  for (const [month, label] of [[12, 'Pending approval after deployment'], [11, 'Post-deployment approval rejected']] as const) {
    await click(host.querySelector(`[aria-label="History month"] button[value="${new Date(2026, month - 1, 1).getTime()}"]`))
    const tiles = host.querySelectorAll('tbody button')
    assert.equal(tiles.length, 1, 'one tile on the deployment day, none on the day the approval changed')
    assert.equal(tiles[0].hasAttribute('data-failed'), false)
    assert.ok(tiles[0].getAttribute('aria-label')!.includes(label))
    await click(tiles[0])
    const dialog = dom.window.document.querySelector('[role="dialog"]')!
    assert.ok(dialog.querySelector('ol')!.textContent!.includes(`Passed · ${label}`))
    assert.equal(dialog.querySelector('time')!.dateTime, date(month, 7).toISOString())
    await click([...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Close'))
  }
})

test('Calendar loads separately, isolates incomplete histories, and drills into actual day and cross-day attempts on demand', async (t) => {
  const time = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime()
  let now = time(8, 12)
  t.mock.method(Date, 'now', () => now)
  const watch = { orgName: 'org', projectName: 'Web', kind: 'build', stageName: '__all__' }
  storage.set('standup:pipeline-run-watches', JSON.stringify(['Client', 'Scorecard', 'Partner'].map((name, i) => ({
    ...watch, name, shortName: `${name} CI`, definitionId: i + 1, id: name,
  }))))
  storage.set('standup:test-lookback-days', '4')
  const record = (id: number, day: number, hour: number, result: string) => ({
    id, result, status: 'completed', buildNumber: `Build ${id}`, finishTime: new Date(time(day, hour)).toISOString(),
  })
  const builds = [
    [record(1, 0, 9, 'failed'), record(2, 0, 10, 'succeeded'), record(3, 7, 9, 'succeeded'),
      record(4, 7, 10, 'failed'), record(5, 7, 11, 'failed'), record(6, 7, 12, 'canceled')],
    [record(1, 4, 8, 'partiallySucceeded'), record(2, 4, 10, 'succeeded')], [record(7, 8, 7, 'succeeded')],
  ]
  const calendarReads: number[] = [], recentReads: number[] = [], timelines: number[] = []
  let partnerUnavailable = true
  let partnerResponse = Promise.withResolvers<void>()
  const original = globalThis.fetch
  t.mock.method(globalThis, 'fetch', async (input: URL, init?: RequestInit) => {
    const url = new URL(input)
    if (url.protocol !== 'https:') return original(input, init)
    if (url.pathname.endsWith('/definitions')) return Response.json({ value: [] })
    if (url.pathname.endsWith('/timeline')) {
      timelines.push(Number(url.pathname.split('/').at(-2)))
      return Response.json({ records: [{ id: 'task', name: 'Probe', result: 'failed', issues: [{ type: 'error', message: 'GET /ready returned 503' }] }] })
    }
    const id = Number(url.searchParams.get('definitions'))
    assert.ok(id >= 1 && id <= 3)
    if (!url.searchParams.has('minTime')) { recentReads.push(id); return Response.json({ value: builds[id - 1] }) }
    calendarReads.push(id)
    if (id === 3) await partnerResponse.promise
    if (id === 3 && partnerUnavailable) {
      if (url.searchParams.has('continuationToken')) return new Response(null, { status: 500 })
      return Response.json({ value: [record(42, 8, 8, 'succeeded')] }, { headers: { 'x-ms-continuationtoken': 'next' } })
    }
    return Response.json({ value: builds[id - 1] })
  })
  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove(); storage.clear() })
  await act(async () => root.render(createElement(Root, null, createElement(PipelinesPage,
    { pat: 'fixture-only', quickFilterInputRef: { current: null }, defaultOrg: 'org', defaultProject: 'Web', autoRefresh: { enabled: true, minutes: 15 } }))))
  const click = (node: Element | undefined | null) => act(async () => { assert.ok(node); (node as HTMLElement).click() })
  const named = (container: Element, label: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === label)
  const dialog = () => dom.window.document.querySelector('[role="dialog"]')!
  const row = (name: string) => [...host.querySelectorAll('tbody tr')].find((r) => r.querySelector('th a')?.textContent === name)!
  const tile = () => row('Client CI').querySelector<HTMLButtonElement>('button[data-failed]')!
  const placeholders = () => row('Partner CI').querySelectorAll('td[aria-hidden="true"] .MuiSkeleton-rounded')
  const status = host.querySelector('main [role="status"]')!
  assert.equal(calendarReads.length, 0)
  await click(named(host, 'Calendar'))
  assert.deepEqual(recentReads, [1, 2, 3])
  const months = [...host.querySelectorAll('[aria-label="History month"] button')]
  const dates = [new Date(2026, 9, 10), new Date(2026, 10, 1), new Date(2026, 11, 8)]
  assert.deepEqual(months.map((b) => b.textContent), dates.map((d) => d.toLocaleDateString(undefined, { month: 'short' })))
  const formatDate = (d: Date) => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
  assert.ok(host.textContent!.includes(`Last 60 days · ${formatDate(dates[0])} – ${formatDate(dates[2])}`))
  assert.match(status.textContent!, /Loading pipeline calendar history/)
  assert.equal(host.querySelector('main [role="progressbar"]'), null)
  assert.equal(row('Partner CI').getAttribute('aria-busy'), 'true')
  assert.equal(placeholders().length, 8)
  assert.equal(row('Partner CI').querySelector('td button'), null)
  assert.doesNotMatch(row('Partner CI').textContent!, /No completed runs|History unavailable/)
  assert.equal(tile().textContent, '3')
  assert.equal(tile().dataset.corner, 'mixed')
  assert.match(tile().getAttribute('aria-label')!, /last failed, earlier pass/)
  assert.equal(row('Scorecard CI').querySelector('button[data-corner="warning"]')?.textContent, '2')
  await click(months[0])
  assert.equal(placeholders().length, 22, 'only Oct 10–31 is inside the window')
  await click(months[2])
  await act(async () => partnerResponse.resolve())
  assert.equal(calendarReads.length, 4)
  assert.equal(placeholders().length, 0)
  assert.equal(status.textContent, '')
  assert.match(row('Partner CI').textContent!, /History unavailable/)
  assert.doesNotMatch(row('Partner CI').textContent!, /No completed runs/)
  partnerUnavailable = false
  partnerResponse = Promise.withResolvers<void>()
  await click(named(row('Partner CI'), 'Retry'))
  assert.equal(placeholders().length, 8)
  assert.equal(tile().textContent, '3', 'retrying one watch keeps other results visible')
  await act(async () => partnerResponse.resolve())
  assert.equal(calendarReads.length, 5)
  assert.equal(calendarReads.at(-1), 3)
  assert.equal(placeholders().length, 0)
  assert.equal(row('Partner CI').hasAttribute('aria-busy'), false)
  assert.match(row('Partner CI').textContent!, /No completed runs/)
  assert.deepEqual(timelines, [])
  await click(tile())
  assert.match(dialog().textContent!, /Failing · Last 2 failed/)
  assert.deepEqual([...dialog().querySelectorAll('ol li a')].map((a) => a.textContent), ['Build 5', 'Build 4', 'Build 3'])
  assert.deepEqual(timelines.sort(), [4, 5])
  assert.match(dialog().textContent!, /Last 2 attempts match/)
  assert.match(dialog().textContent!, /2 matching attempts across 1 day/)
  await click(named(dialog(), 'Check 1 earlier failure in this window'))
  assert.match(dialog().textContent!, /3 matching attempts across 2 days/)
  assert.deepEqual(timelines.sort(), [1, 4, 5], 'already checked attempts are not fetched again')
  await click([...dialog().querySelectorAll('button')].find((b) => b.textContent.startsWith('View ')))
  assert.match(dialog().textContent!, /Recovered · Latest passed/)
  await click(named(dialog(), 'Back to day'))
  assert.match(dialog().textContent!, /3 matching attempts across 2 days/)
  await click(named(dialog(), 'Close'))
  await click(months[1])
  assert.equal(row('Client CI').querySelector('button[data-corner="mixed"]')?.textContent, '2')
  await click(named(host, 'Runs'))
  await click(named(host, 'Calendar'))
  assert.equal(calendarReads.length, 5, 'switching views or months reuses the loaded window')
  assert.equal(recentReads.length, 3)
  const partnerTile = () => row('Partner CI').querySelector('td button[aria-haspopup="dialog"]')
  assert.match(partnerTile()!.getAttribute('aria-label')!, /1 run, last passed/)
  builds[2].push(record(8, 8, 9, 'failed'))
  partnerResponse = Promise.withResolvers<void>()
  await click(host.querySelector('button[aria-label="Refresh"]'))
  assert.match(status.textContent!, /Loading pipeline calendar history/)
  assert.equal(placeholders().length, 8, 'manual refresh replaces cached day cells until this watch finishes')
  assert.equal(partnerTile(), null)
  assert.equal(tile().textContent, '3', 'a completed watch is usable without waiting for other watches')
  await act(async () => partnerResponse.resolve())
  assert.equal(placeholders().length, 0)
  assert.match(partnerTile()!.getAttribute('aria-label')!, /2 runs, last failed/)
  assert.equal(status.textContent, '')

  partnerResponse = Promise.withResolvers<void>()
  now += 15 * 60_000
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('focus')))
  assert.match(status.textContent!, /Loading pipeline calendar history/)
  assert.equal(placeholders().length, 0, 'automatic refresh keeps the loaded calendar visible')
  assert.match(partnerTile()!.getAttribute('aria-label')!, /2 runs, last failed/)
  await act(async () => partnerResponse.resolve())
  await click(host.querySelector('[aria-label="Pipeline options"]'))
  const field = () => dialog().querySelector<HTMLInputElement>('input[type="number"]')!
  const setDays = async (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.set!.call(field(), value)
    field().dispatchEvent(new dom.window.Event('input', { bubbles: true }))
  })
  await setDays('0'); await click(named(dialog(), 'Save'))
  assert.equal(field().getAttribute('aria-invalid'), 'true')
  await setDays('1'); await click(named(dialog(), 'Cancel'))
  assert.equal(storage.has('standup:pipeline-history-days'), false)
  await click(host.querySelector('[aria-label="Pipeline options"]'))
  await setDays('1'); await click(named(dialog(), 'Save'))
  assert.equal(storage.get('standup:test-lookback-days'), '4')
  assert.equal(storage.get('standup:pipeline-history-days'), '1')
  assert.match(host.textContent!, /Last 1 day/)
  assert.equal(host.querySelectorAll('thead th').length, 2)
  assert.equal(row('Client CI').querySelector('button'), null, 'yesterday is outside the saved range')
  assert.equal(recentReads.length, 3)
})

test('Tests retains data across team changes, honors active-page auto-refresh, and supports Refresh and PAT changes', async (t) => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  let autoRefresh = { enabled: false, minutes: 15 }
  storage.set('standup:test-pipelines', JSON.stringify([
    { id: 'web', orgName: 'org', projectName: 'Example', kind: 'build', definitionId: 7, name: 'Web', stageName: 'E2E' },
  ]))
  const requests: { url: URL; signal: AbortSignal | null | undefined }[] = []
  let finishRequest: (() => void) | undefined
  const previousFetch = globalThis.fetch
  globalThis.fetch = (async (input: URL, init?: RequestInit) => {
    const url = new URL(input)
    if (url.protocol !== 'https:') return previousFetch(input, init)
    assert.ok(url.pathname.endsWith('/_apis/build/builds'), `Unexpected request: ${url}`)
    requests.push({ url, signal: init?.signal })
    await new Promise<void>((resolve) => { finishRequest = resolve })
    return new Response(JSON.stringify({ value: [] }), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch

  const host = dom.window.document.createElement('div')
  dom.window.document.body.append(host)
  const root = createRoot(host)
  t.after(async () => {
    await act(async () => root.unmount())
    host.remove()
    storage.clear()
    globalThis.fetch = previousFetch
  })

  const render = async (activeView: AppView, team = 'a', pat: string | null = 'token') => {
    await act(async () => root.render(createElement(Root, null, createElement(StandupContent, {
      activeView,
      teamAssignmentsPageProps: { selectedTeamId: team },
      qualityAssurancePageProps: {},
      backlogPageProps: {},
      testsPageProps: {
        pat, defaultOrg: team, defaultProject: team,
        autoRefresh,
        teamIterations: [{ name: `Sprint ${team}`, path: `Project\\${team}`, timeFrame: 'current', startDate: '2026-11-02', finishDate: '2026-11-13' }],
      },
    }))))
  }
  const refresh = () => host.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')!
  const complete = async () => {
    assert.ok(finishRequest, 'a request is in flight')
    await act(async () => finishRequest!())
    assert.equal(refresh().disabled, false)
  }

  await render('development')
  assert.equal(requests.length, 0, 'Tests does not fetch before its first visit')
  assert.equal(host.querySelector('h1'), null)

  await render('tests')
  assert.equal(requests.length, 1)
  const heading = host.querySelector('h1')!
  const calendar = host.querySelector<HTMLButtonElement>('button[value="calendar"]')!
  await act(async () => calendar.click())

  await render('backlog')
  assert.ok(heading.closest('[hidden]'), 'inactive Tests is hidden from view and accessibility')
  await render('backlog', 'b')
  assert.equal(requests[0].signal?.aborted, false, 'navigation and team changes do not abort an in-flight load')
  await complete()

  await render('tests', 'b')
  assert.equal(host.querySelector('h1'), heading, 'Tests remains mounted')
  assert.equal(heading.closest('[hidden]'), null)
  assert.equal(requests.length, 1, 'returning with another team reuses the loaded results')
  assert.equal(calendar.getAttribute('aria-pressed'), 'true', 'the selected view is preserved')

  await render('development', 'b')
  await render('tests', 'b')
  assert.equal(requests.length, 1, 'ordinary navigation also reuses results')

  await act(async () => refresh().click())
  assert.equal(requests.length, 2, 'explicit Refresh still reloads')
  await complete()

  await render('backlog', 'b')
  await render('backlog', 'b', 'replacement-token')
  assert.equal(requests.length, 3, 'a changed PAT still reloads')
  await complete()
  await render('tests', 'b', 'replacement-token')
  assert.equal(requests.length, 3)

  autoRefresh = { enabled: true, minutes: 15 }
  await render('tests', 'b', 'replacement-token')
  now += 15 * 60_000
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('focus')))
  assert.equal(requests.length, 4, 'active Tests auto-refreshes when its results reach the threshold')
  now += 20 * 60_000
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('focus')))
  assert.equal(requests.length, 4, 'an in-flight request is not overlapped')
  await complete()

  await render('backlog', 'b', 'replacement-token')
  now += 20 * 60_000
  await act(async () => dom.window.dispatchEvent(new dom.window.Event('focus')))
  assert.equal(requests.length, 4, 'hidden Tests does not auto-refresh')
  await render('tests', 'b', 'replacement-token')
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)) })
  assert.equal(requests.length, 5, 'returning to stale Tests auto-refreshes')
  await complete()

  await render('backlog', 'b', null)
  await render('tests', 'b', null)
  assert.equal(refresh().disabled, true, 'clearing the PAT disables loading')
  assert.equal(requests.length, 5)
})
