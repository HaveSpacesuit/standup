import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { act, createElement } from 'react'
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'
import type { SavedQueryResults, SavedQueryWorkItem, SavedQueryWorkItemLink } from '../src/ado/savedQueriesApi.ts'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
// Pins, daily visits and the last view are kept in the bare storage globals.
for (const name of ['localStorage', 'sessionStorage'] as const) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value: dom.window[name] })
  after(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else Reflect.deleteProperty(globalThis, name)
  })
}
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Document: dom.window.Document,
  Element: dom.window.Element,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  ShadowRoot: dom.window.ShadowRoot,
  MutationObserver: dom.window.MutationObserver,
  IS_REACT_ACT_ENVIRONMENT: true,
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
const { QueriesPage } = await server.ssrLoadModule('/src/features/standup/pages/QueriesPage.tsx')
const { pinnedQueriesStorageKey, queryVisitStorageKey } = await server.ssrLoadModule('/src/features/standup/utils/savedQueries.ts')
const { WorkItemEditingContext } = await server.ssrLoadModule('/src/features/standup/components/workItemEditingContext.ts')

const document = dom.window.document
const QUERY_ID = '348eb859-5ad0-4ced-a9b2-93b37077a2f5'
const team = {
  id: 'team', displayName: 'Team', orgName: 'org', projectName: 'Project', teamName: 'Team', areaPath: 'Project', iterationPath: 'Project', repoName: '',
}
const workItemUrl = (id: number) => `https://dev.azure.com/org/Project/_workitems/edit/${id}`
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString()
const item = (id: number, title: string, changedDaysAgo: number): SavedQueryWorkItem => ({
  id, title, state: 'Active', workItemType: 'Bug', createdAt: daysAgo(90), recentActivityAt: daysAgo(changedDaysAgo),
  workItemUrl: workItemUrl(id), tags: [], queryFields: {},
})
// The default quiet threshold is 7 days, so only Stale is quiet; Linked is the only row with linked work.
const results: SavedQueryResults = {
  query: { id: QUERY_ID, name: 'Service cases', path: 'Shared Queries', queryType: 'flat', isMine: false },
  columns: [
    { name: 'ID', referenceName: 'System.Id' },
    { name: 'Title', referenceName: 'System.Title' },
    { name: 'Changed Date', referenceName: 'System.ChangedDate' },
  ],
  sortColumns: [],
  items: [item(1, 'Linked', 1), item(2, 'Stale', 40), item(3, 'Unlinked', 2)],
  totalIds: 3,
}
const link = (id: number): SavedQueryWorkItemLink => ({ id, title: `Fix ${id}`, relation: 'System.LinkTypes.Related' })

type Patch = { id: number; workItemUrl: string; preview?: boolean; fields: { title: string; tags: string[] } }
const patchFor = (id: number, extra: Partial<Patch> = {}): Patch =>
  ({ id, workItemUrl: workItemUrl(id), fields: { title: `Item ${id}`, tags: [] }, ...extra })

function createEngine(queryResults: SavedQueryResults = results) {
  const listeners = new Set<(patch: Patch) => void>()
  const linkReads: number[][] = []
  let linksByItem: Record<number, SavedQueryWorkItemLink[]> = { 1: [link(900)] }
  let releaseLinks!: () => void
  let linksGate: Promise<void> | null = new Promise((resolve) => { releaseLinks = resolve })
  const engine = {
    getSavedQueryNames: async () => ({ names: { [QUERY_ID]: 'Service cases' }, error: null }),
    getSavedQueryResults: async () => ({ ...queryResults }),
    getSavedQueryLinks: async (_team: unknown, ids: readonly number[]) => {
      linkReads.push([...ids])
      if (linksGate) await linksGate
      return Object.fromEntries(ids.flatMap((id) => linksByItem[id] ? [[id, linksByItem[id]]] : []))
    },
    getWorkItemPreview: async () => { throw new Error('No preview in this test') },
    getWorkItemAttachment: () => null,
    subscribeWorkItemPatches: (listener: (patch: Patch) => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return {
    engine,
    linkReads,
    setLinks: (next: Record<number, SavedQueryWorkItemLink[]>) => { linksByItem = next },
    releaseLinks: () => act(async () => {
      linksGate = null
      releaseLinks()
    }),
    publish: (patch: Patch) => act(async () => listeners.forEach((listener) => listener(patch))),
  }
}

async function mount(t: TestContext, engine: unknown, seedStorage?: () => void, editing: unknown = null) {
  localStorage.clear()
  localStorage.setItem(pinnedQueriesStorageKey(team.id), JSON.stringify([QUERY_ID]))
  seedStorage?.()
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => {
    await act(async () => root.unmount())
    host.remove()
  })
  const page = createElement(QueriesPage, {
    patConfigured: true,
    autoRefresh: { enabled: false, minutes: 15 },
    queryEngine: engine,
    teamOptions: [team],
    selectedTeamId: team.id,
    onTeamChange: () => {},
    teamManagementUrl: '',
    quickFilterInputRef: { current: null },
    rememberLastView: false,
  })
  await act(async () => root.render(createElement(Root, null,
    editing ? createElement(WorkItemEditingContext.Provider, { value: editing }, page) : page)))
  return host
}

const click = (element: Element | null | undefined) => act(async () => (element as HTMLElement).click())
const facet = (host: Element, key: string) => host.querySelector<HTMLElement>(`[data-attention-facet="${key}"]`)!
const facetLabel = (host: Element, key: string) => facet(host, key).querySelector('[aria-pressed]')!
// The toolbar's view toggle is a group too, so find the bar from one of its chips.
const signalBar = (host: Element) => facet(host, 'new').closest('[role="group"]')!
const barStatus = (host: Element) => signalBar(host).parentElement!.querySelector('[role="status"]')!
const buttonNamed = (host: Element, pattern: RegExp) =>
  [...host.querySelectorAll<HTMLElement>('button')].find((button) => pattern.test(button.textContent ?? ''))
const rowEmphasis = (host: Element) => Object.fromEntries([...host.querySelectorAll('tbody tr')]
  .flatMap((row) => {
    const id = row.querySelector('.work-item-id')?.textContent?.match(/\d+/)?.[0]
    return id ? [[id, row.getAttribute('data-emphasis')]] : []
  }))
const press = (key: string) => act(async () => {
  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
})
const panel = () => document.querySelector<HTMLElement>('aside#queries-preview-panel')
const panelTitle = () => panel()?.querySelector('h2')?.textContent
const rowFor = (host: Element, id: number) => host.querySelector(`tr[data-preview-id="${id}"]`)!
/** Just enough of the editing controls to render with, noting which items a right-click opened the menu for. */
const editingFake = (menus: number[]) => ({
  editor: { canEdit: () => true, isBusy: () => false, reload: async () => {} },
  openMenu: () => {}, openField: () => {}, openLink: () => {}, canLink: () => true, handleKeyDown: () => {},
  handleContextMenu: (target: { id: number }, event: Event) => {
    event.preventDefault()
    menus.push(target.id)
  },
})

test('a signal highlights its rows in place, like the Backlog, and No linked work is counted once links load', async (t) => {
  const { engine, releaseLinks } = createEngine()
  const host = await mount(t, engine)

  const bar = signalBar(host)
  assert.equal(document.getElementById(bar.getAttribute('aria-labelledby') ?? '')?.textContent, 'Signals')
  assert.equal(host.querySelector('[aria-label="Sort query results"]'), null, 'the header sort replaces the Query order menu')
  assert.equal(facetLabel(host, 'nolink').getAttribute('aria-label'), 'No linked work, still counting')
  assert.match(facet(host, 'nolink').textContent!, /No linked work…$/)
  assert.ok(facet(host, 'nolink').classList.contains('Mui-disabled'))
  assert.equal(facetLabel(host, 'quiet').getAttribute('aria-label'), 'Quiet 7d+, 1 work item')
  assert.ok(facet(host, 'new').classList.contains('Mui-disabled'), 'a first visit has nothing new')

  await releaseLinks()
  assert.equal(facetLabel(host, 'nolink').getAttribute('aria-label'), 'No linked work, 2 work items')

  // The first visit lists every row under the collapsed earlier group, whose header counts the highlighted rows.
  await click(facet(host, 'quiet'))
  assert.equal(facetLabel(host, 'quiet').getAttribute('aria-pressed'), 'true')
  assert.equal(barStatus(host).textContent, '1 of 3 work items highlighted · Quiet 7d+')
  assert.match(buttonNamed(host, /earlier in this query/)!.parentElement!.textContent!, / · 1 match$/)
  await click(buttonNamed(host, /Show earlier/))
  assert.deepEqual(rowEmphasis(host), { 1: 'dim', 2: 'match', 3: 'dim' }, 'other rows stay listed, faded')

  await click(host.querySelector('[aria-label="Refresh"]'))
  assert.equal(facetLabel(host, 'quiet').getAttribute('aria-pressed'), 'true', 'a refresh keeps the signal')

  await click(buttonNamed(host, /^Clear$/))
  assert.equal(buttonNamed(host, /^Clear$/), undefined)
  assert.deepEqual(rowEmphasis(host), { 1: null, 2: null, 3: null })
})

test('saving a row reads its links again, so No linked work stays current', async (t) => {
  const { engine, releaseLinks, linkReads, setLinks, publish } = createEngine()
  const host = await mount(t, engine)
  await releaseLinks()
  await click(facet(host, 'nolink'))
  await click(buttonNamed(host, /Show earlier/))
  assert.deepEqual(rowEmphasis(host), { 1: 'dim', 2: 'match', 3: 'match' })

  // An unconfirmed edit, an unlisted item, and the same ID in another organization read nothing.
  await publish(patchFor(3, { preview: true }))
  await publish(patchFor(4))
  await publish(patchFor(3, { workItemUrl: 'https://dev.azure.com/other/Project/_workitems/edit/3' }))
  assert.deepEqual(linkReads, [[1, 2, 3]])

  setLinks({ 1: [link(900)], 3: [link(901)] })
  await publish(patchFor(3))
  assert.deepEqual(linkReads, [[1, 2, 3], [3]])
  assert.equal(facetLabel(host, 'nolink').getAttribute('aria-label'), 'No linked work, 1 work item')
  assert.deepEqual(rowEmphasis(host), { 1: 'dim', 2: 'match', 3: 'dim' })
})

test('the table keeps fixed column widths like the Backlog, and tags stay in the Work item column', async (t) => {
  const { engine } = createEngine({
    ...results,
    columns: [
      ...results.columns.slice(0, 2),
      { name: 'Tags', referenceName: 'System.Tags' },
      { name: 'ServiceNow Case Id', referenceName: 'Custom.ServiceNowCaseId' },
      { name: 'Notes', referenceName: 'Custom.Notes' },
      results.columns[2],
    ],
    items: results.items.map((entry) => ({
      ...entry,
      tags: ['Escalated'],
      queryFields: { 'Custom.ServiceNowCaseId': `CS075052${entry.id}`, 'Custom.Notes': 'A customer note long enough to wrap in its column' },
    })),
  })
  const host = await mount(t, engine)

  assert.deepEqual([...host.querySelectorAll('thead th')].map((cell) => cell.textContent), ['Work item', 'ServiceNow Case Id', 'Notes', 'Last change'])
  // The Work item column takes the spare width. The case ID column fits its header's longest word and the sort arrow,
  // and the notes column stops at the cap and wraps.
  const widths = [...host.querySelectorAll<HTMLElement>('colgroup col')].map((col) => col.style.width)
  assert.deepEqual(widths, ['', '144px', '240px', '136px'])
  assert.equal(host.querySelector('table')!.style.minWidth, `${360 + 144 + 240 + 136}px`)

  await click(buttonNamed(host, /Show earlier/))
  assert.match(host.querySelector('tbody th[scope="row"]')!.textContent!, /Escalated/)
})

test('a skeleton like the Backlog\'s stands in for the Signals bar and rows on the first load and on Refresh', async (t) => {
  const { engine } = createEngine()
  let release = () => {}
  const hold = () => new Promise<void>((resolve) => { release = resolve })
  let gate = hold()
  engine.getSavedQueryResults = async () => {
    await gate
    return { ...results }
  }
  const host = await mount(t, engine)
  const loadingStatus = () => [...host.querySelectorAll('[role="status"]')].find((node) => /Loading query/.test(node.textContent ?? ''))
  const skeleton = () => host.querySelector('[data-queries-signals-skeleton]')

  assert.equal(loadingStatus()?.textContent, 'Loading query...Running “Service cases” in Azure DevOps.')
  assert.equal(skeleton()?.getAttribute('aria-hidden'), 'true')
  assert.equal(host.querySelector('[data-attention-facet]'), null, 'the skeleton stands in for the Signals bar')
  assert.ok(host.querySelector('[aria-label="Refresh"]')!.hasAttribute('disabled'))

  await act(async () => release())
  assert.equal(loadingStatus(), undefined)
  assert.equal(skeleton(), null)
  assert.ok(signalBar(host))

  gate = hold()
  await click(host.querySelector('[aria-label="Refresh"]'))
  assert.ok(loadingStatus(), 'a refresh shows the skeleton again')
  assert.ok(skeleton())

  await act(async () => release())
  assert.equal(loadingStatus(), undefined)
  assert.ok(signalBar(host))
})

test('rows work like the Backlog: tools follow the title, a click previews beside the table, a right-click opens the menu', async (t) => {
  const { engine } = createEngine()
  const menus: number[] = []
  const host = await mount(t, engine, undefined, editingFake(menus))
  await click([...host.querySelectorAll('[aria-label="Query view"] button')].find((button) => button.textContent === 'Table'))

  // Reload, Edit and the eye button sit in the Work item cell, after the title, so there is no Actions column.
  const tools = [...rowFor(host, 1).querySelectorAll('th[scope="row"] .work-item-actions button, th[scope="row"] .preview-toggle')]
    .map((button) => button.getAttribute('aria-label'))
  assert.equal(tools.length, 3)
  assert.match(tools[0]!, /^Reload /)
  assert.match(tools[1]!, /^Edit /)
  assert.equal(tools[2], 'Preview 1')
  assert.deepEqual([...host.querySelectorAll('thead th')].map((cell) => cell.textContent), ['Work item', 'Last change'])

  await click(rowFor(host, 1).querySelector('td'))
  assert.equal(panelTitle(), 'Linked')
  assert.equal(panel()!.closest('[data-preview-layout]')!.contains(host.querySelector('table')), true, 'the panel sits beside the table')
  assert.ok(rowFor(host, 1).classList.contains('Mui-selected'))
  assert.match(panel()!.querySelector('.facts')!.textContent!, /State.*Assigned.*Age.*Last change/)

  const openPanel = panel()
  await click(rowFor(host, 3).querySelector('td'))
  assert.equal(panel() === openPanel, true)
  assert.equal(panelTitle(), 'Unlinked')
  await click(rowFor(host, 3).querySelector('td'))
  assert.equal(panel(), null)
  await click(rowFor(host, 1).querySelector('td'))
  assert.equal(panelTitle(), 'Linked')

  await act(async () => {
    rowFor(host, 3).dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 50 }))
  })
  assert.deepEqual(menus, [3])

  // Sorted by Last change, the rows read 1 day, 2 days, then 40 days, and the arrows follow that order, not the query's.
  await click([...host.querySelectorAll('thead .MuiTableSortLabel-root')].find((label) => /Last change/.test(label.textContent ?? '')))
  await press('ArrowDown')
  assert.equal(panelTitle(), 'Unlinked')
  await press('ArrowDown')
  assert.equal(panelTitle(), 'Stale')
  await press('Escape')
  assert.equal(panel(), null)
})

test('the toolbar matches the other pages: the query picker adds queries, and Mark seen sits on the Inbox New group', async (t) => {
  const { engine } = createEngine()
  // A visit on an earlier day saw items 1 and 2, so item 3 is new today.
  const host = await mount(t, engine, () => localStorage.setItem(
    queryVisitStorageKey(team.orgName, team.projectName, QUERY_ID),
    JSON.stringify({ day: '2000-01-01', lastSeen: Date.now() - 86_400_000, baselineAt: null, baselineIds: null, seenIds: [1, 2] }),
  ))
  const toolbar = host.querySelector('header')!
  assert.equal(toolbar.querySelector('h1')?.textContent, 'Queries')
  // Like Triage, the View toggle lists Table first; Queries still opens on the Inbox for the daily review.
  assert.deepEqual([...toolbar.querySelectorAll('[aria-label="Query view"] button')].map((button) => [button.textContent, button.getAttribute('aria-pressed')]),
    [['Table', 'false'], ['Inbox', 'true']])
  assert.equal(buttonNamed(toolbar, /^(Add query|Unpin|Mark seen)$/), undefined)
  const openInAdo = [...toolbar.querySelectorAll('a')].find((anchor) => /^Open in ADO/.test(anchor.textContent ?? ''))!
  assert.equal(openInAdo.getAttribute('href'), `https://dev.azure.com/org/Project/_queries/query/${QUERY_ID}`)
  assert.equal(openInAdo.getAttribute('target'), '_blank')

  const picker = toolbar.querySelector('[role="combobox"][aria-label="Query"]')!
  assert.equal(picker.textContent, 'Service cases')
  await act(async () => { picker.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 })) })
  const listbox = document.querySelector('[role="listbox"]')!
  const options = [...listbox.querySelectorAll<HTMLElement>('[role="option"]')]
  assert.deepEqual(options.map((option) => option.textContent), ['Service cases', 'Add query…'])
  assert.equal(listbox.querySelectorAll('[role="separator"]').length, 1)
  await click(options[1])
  assert.equal(document.querySelector('[role="dialog"] h2')?.textContent, 'Add an Azure DevOps query')
  assert.equal(picker.textContent, 'Service cases', 'Add query does not change the selected query')
  await click(buttonNamed(document.querySelector('[role="dialog"]')!, /^Close$/))

  const newGroup = () => host.querySelector('tbody tr td')!
  assert.match(newGroup().textContent!, /^New to this query today · 1Mark seen$/)
  await click(buttonNamed(newGroup(), /^Mark seen$/))
  assert.equal(newGroup().textContent, 'New to this query today · 0')
  assert.match(host.querySelector('tbody')!.textContent!, /No new cases since your last daily visit\./)
})
