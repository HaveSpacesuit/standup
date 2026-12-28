import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test, type TestContext } from 'node:test'
import { act, createElement, Fragment, useState } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import type { WorkItemPreview, WorkItemSummary } from '../src/ado/types.ts'
import type { WorkItemPreviewSource } from '../src/features/standup/hooks/useWorkItemPreview.ts'
import type { QuickAssignAdvice } from '../src/features/standup/utils/quickAssignAdvice.ts'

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
const { useQuickAssign } = await server.ssrLoadModule('/src/features/standup/hooks/useQuickAssign.ts')
const { useWorkItemEditor } = await server.ssrLoadModule('/src/features/standup/hooks/useWorkItemEditor.ts')
const { useWorkItemPatches } = await server.ssrLoadModule('/src/features/standup/hooks/useWorkItemPatches.ts')
const { applyWorkItemPatch, workItemUrlFor } = await server.ssrLoadModule('/src/ado/workItemPatch.ts')
const { WorkItemEditingProvider } = await server.ssrLoadModule('/src/features/standup/components/WorkItemEditing.tsx')
const { AdoQueryEngine } = await server.ssrLoadModule('/src/ado/queryEngine.ts')
const { DEFAULT_TAG_RULES } = await server.ssrLoadModule('/src/ado/workItemStatus.ts')
const team = { id: 'team', orgName: 'org', projectName: 'Project', areaPath: 'Project\\Team', displayName: 'Team', teamName: 'Team', repoName: '', iterationPath: 'Project' }
const developer = { displayName: 'Developer', uniqueName: 'dev@example.invalid' }
const iterations = [
  { name: 'S1', path: 'Project\\S1', timeFrame: 'current', startDate: '2026-01-01' },
  { name: 'S2', path: 'Project\\S2', timeFrame: 'future', startDate: '2026-02-01' },
  { name: 'S3', path: 'Project\\S3', timeFrame: 'future', startDate: '2026-03-01' },
]
const iterationWindow = {
  current: { name: iterations[0].name, fullName: iterations[0].path },
  next: { name: iterations[1].name, fullName: iterations[1].path },
}
const makeItem = (id: number, fields: Partial<WorkItemSummary> = {}): WorkItemSummary => ({
  id, title: `Candidate ${id}`, state: 'Approved', workItemType: 'Product Backlog Item', status: 'New',
  iterationPath: 'Project\\S1', sprintName: 'S1', effort: 8,
  workItemUrl: workItemUrlFor(team, id), workItemIconUrl: 'https://example.test/icons/list', ...fields,
})
const engine = new AdoQueryEngine('nonfunctional-test-token')

function Harness({ lens = 'people', emptyDeveloper = false, extraSprints = false, attention = false, previewSource, initialItems, showUnassigned = false, advise }: {
  lens?: 'people' | 'sprint'
  emptyDeveloper?: boolean
  extraSprints?: boolean
  attention?: boolean
  previewSource?: WorkItemPreviewSource
  initialItems?: WorkItemSummary[]
  showUnassigned?: boolean
  advise?: (memberKey: string) => QuickAssignAdvice | null
}) {
  const [scopeKey, setScopeKey] = useState('scope')
  const [items, setItems] = useState(initialItems ?? [...(emptyDeveloper ? [] : [makeItem(100, { assignedTo: developer })]), makeItem(1, { tags: attention ? ['release', 'E2E'] : [] }), makeItem(2, { workItemType: 'Bug', workItemIconUrl: 'https://example.test/icons/insect', effort: undefined, tags: attention ? ['Released'] : [] }),
    ...(extraSprints ? [
      makeItem(3, { iterationPath: 'Project\\S2', sprintName: 'S2' }),
      makeItem(4, { iterationPath: 'Project\\S3', sprintName: 'S3' }),
    ] : []),
  ])
  const editor = useWorkItemEditor({ engine: null, team, iterations, statesByType: {}, projectStates: [], members: [], knownTags: [], effortSuggestions: [], tagRules: DEFAULT_TAG_RULES })
  useWorkItemPatches(engine, (patch) => setItems((current) => applyWorkItemPatch(current, patch)))
  const controller = useQuickAssign({
    previewSource,
    advise,
    attentionTags: attention ? ['E2E', 'Release'] : [],
    engine, team, items, iterations, tagRules: DEFAULT_TAG_RULES, scopeKey,
    onAssigned: (updated: WorkItemSummary) => setItems((current) => current.map((item) => item.id === updated.id ? updated : item)),
    onRefresh: () => setItems((current) => current.filter((item) => item.id !== 1)),
    notifyUndoable: editor.notifyUndoable,
  })
  return createElement(Fragment, null,
    createElement('button', { onClick: () => setScopeKey('other') }, 'Switch scope'),
    createElement('button', { onClick: () => controller.open({ displayName: 'Other developer', uniqueName: 'other@example.invalid' }) }, 'Switch developer'),
    createElement('button', { onClick: controller.close }, 'Close picker'),
    createElement('button', { onClick: () => setItems((current) => current.filter((item) => item.id !== 2)) }, 'Remove candidate'),
    createElement(KanbanBoard, {
      quickAssign: controller, lens, patConfigured: true, isLoading: false, membersError: null, workItemsError: null, assigneesError: null,
      members: [developer], selectedMemberFilter: showUnassigned ? '' : 'Developer',
      // The person filter hides all unassigned candidates from the board, but not from Quick assign.
      workItems: showUnassigned ? items : items.filter((item) => item.assignedTo?.uniqueName === developer.uniqueName),
      currentIterationName: 'S1', changeHighlightsByItemId: {}, rolledOverItemIds: {}, teamIterations: iterations, iterationWindow,
      workItemAssignees: Object.fromEntries(items.map((item) => [item.id, { kind: item.assignedTo ? 'team-member' : 'unassigned', label: item.assignedTo ? 'Developer' : 'Unassigned' }])),
    }),
    createElement(WorkItemEditingProvider, { editor }, null),
  )
}

async function render(t: TestContext, props = {}, predecessors: ReadonlyMap<number, ReadonlySet<number>> = new Map()) {
  t.mock.method(engine, 'getUnfulfilledPredecessors', async () => predecessors)
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()); host.remove() })
  await act(async () => root.render(createElement(Root, null, createElement(Harness, props))))
  return host
}

test('Quick assign renders waiting items last and does not suggest them', async (t) => {
  const host = await render(t, { initialItems: adviceItems(), advise: () => makeAdvice() }, new Map([[1, new Set([2])]]))
  await click(trigger(host))
  const groups = [...host.querySelectorAll('[aria-label="Available work items"] > section')]
  assert.equal(groups.at(-1)?.getAttribute('aria-label'), 'Waiting on predecessors')
  const inputs = [...host.querySelectorAll<HTMLInputElement>('[aria-label="Available work items"] input[type="radio"]')]
  assert.deepEqual(inputs.filter(({ value }) => value === '1').map((input) => input.closest('section')?.getAttribute('aria-label')),
    ['Waiting on predecessors'])
  assert.ok(inputs.findIndex(({ value }) => value === '2') < inputs.findIndex(({ value }) => value === '1'))
  await click(inputs.find(({ value }) => value === '1')!)
  assert.equal(button(host, 'Assign to Developer').disabled, false)
})
const click = (element: Element) => act(async () => (element as HTMLElement).click())
const button = (host: Element, text: string) => [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === text)!
const toast = () => document.querySelector('.MuiSnackbar-root [role="alert"]')!
const trigger = (host: Element) => host.querySelector('[aria-label="Quick assign to Developer"]')!
const previewButton = (host: Element, id: number) => host.querySelector<HTMLButtonElement>(`[aria-label="Preview ${id}"]`)!
const previewDialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
const makePreview = (id: number, text: WorkItemPreview['text'] = {}): WorkItemPreview => ({
  id, text, attachments: [], comments: [], commentCount: 0, links: [], hyperlinks: [], developmentLinks: 0,
})
const makePreviewSource = (load: WorkItemPreviewSource['load']): WorkItemPreviewSource => ({
  key: 'preview-test', load, peek: () => undefined, images: { canLoad: () => false, load: () => null },
})
const openPreview = async (host: Element, id: number) => {
  await act(async () => previewButton(host, id).focus())
  await click(previewButton(host, id))
}

test('attention badges use exact names without adding or reordering eligible candidates', async (t) => {
  const host = await render(t, { attention: true })
  await click(trigger(host))
  const rows = [...host.querySelectorAll('[role="radiogroup"] input')]
  assert.deepEqual(rows.map((row) => row.getAttribute('value')), ['1', '2'])
  const badges = rows[0].closest('label')!.querySelector('[aria-label="Attention tags"]')!
  assert.match(badges.textContent!, /E2E.*Release/)
  assert.equal(rows[1].closest('label')!.querySelector('[aria-label="Attention tags"]'), null)
  assert.equal(button(host, 'Assign to Developer').disabled, true)
})

test('quick assign displays current and next sprint labels beside their group headings', async (t) => {
  const host = await render(t, { extraSprints: true })
  await click(trigger(host))
  const headings = [...host.querySelectorAll('[role="radiogroup"] h4')]
  assert.deepEqual(headings.map((heading) => heading.textContent), ['S1Current sprint', 'S2Next sprint', 'S3'])
  assert.equal(host.querySelectorAll('input[type="radio"]').length, 4)
})

test('Unassigned cards omit next-sprint work while preserving priority and developer order', async (t) => {
  const initialItems = [
    makeItem(1, { workItemType: 'Bug', effort: 4, severity: '1 - Critical', priority: 1 }),
    makeItem(2, { workItemType: 'Bug', effort: 4, severity: '4 - Low', priority: 4, tags: ['attention needed'] }),
    makeItem(3, { effort: 3 }),
    makeItem(4, { workItemType: 'Bug', effort: 4, severity: '4 - Low', priority: 1, tags: ['ATTENTION NEEDED'] }),
    makeItem(5, { effort: 13 }),
    makeItem(6, { workItemType: 'Task', status: 'Active', state: 'Active' }),
    makeItem(7, { effort: 0 }),
    makeItem(8, { workItemType: 'Task' }),
    makeItem(9, { iterationPath: 'project\\s2', sprintName: 'S2', effort: 21 }),
    makeItem(10, { iterationPath: 'Project\\S3', sprintName: 'S3' }),
    makeItem(102, { assignedTo: developer, effort: 13 }),
    makeItem(101, { assignedTo: developer, effort: 1 }),
    makeItem(103, { assignedTo: developer, iterationPath: 'Project\\S2', sprintName: 'S2' }),
  ]
  const host = await render(t, { initialItems, showUnassigned: true })
  for (const more of [...host.querySelectorAll('button')].filter((entry) => /^Show \d+ more$/.test(entry.textContent ?? ''))) {
    await click(more)
  }
  const cardIds = () => [...host.querySelectorAll('[data-development-card]')].map((card) => Number(card.getAttribute('data-card-id')))
  assert.deepEqual(cardIds(), [101, 102, 103, 5, 3, 7, 4, 2, 1, 8, 10, 6])
  await click(trigger(host))
  const pickerIds = [...host.querySelectorAll('[role="radiogroup"] input')].map((input) => Number(input.getAttribute('value')))
  assert.deepEqual(pickerIds, [5, 3, 4, 2, 1, 9, 10])
  assert.deepEqual(cardIds().filter((id) => pickerIds.includes(id)), pickerIds.filter((id) => id !== 9))
  assert.doesNotMatch(host.querySelector('[role="radiogroup"]')!.textContent!, /Value|Priority order/)
})

test('next-sprint candidates do not create an Unassigned row, but are still available in Quick assign', async (t) => {
  const host = await render(t, {
    initialItems: [makeItem(9, { iterationPath: 'Project\\S2', sprintName: 'S2' })],
    showUnassigned: true,
  })
  assert.equal(host.querySelectorAll('[data-lane="__unassigned__"]').length, 0)
  await click(trigger(host))
  assert.ok(host.querySelector('[role="radiogroup"] input[value="9"]'))
})

test('inline queue ignores the board person filter, shows only compact metadata, assigns explicitly, closes, and restores focus', async (t) => {
  const writes: unknown[] = []
  let assignee: typeof developer | undefined
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    if (init.method === 'PATCH') {
      const patch = JSON.parse(String(init.body))
      writes.push(patch)
      assignee = patch[1].op === 'remove' ? undefined : developer
    }
    return new Response(JSON.stringify({ id: 1, rev: 7 + writes.length, fields: {
      'System.Title': 'Candidate 1', 'System.WorkItemType': 'Product Backlog Item', 'System.State': 'Approved',
      'System.IterationPath': 'Project\\S1', 'System.AreaPath': 'Project\\Team',
      'Microsoft.VSTS.Scheduling.Effort': 8, 'System.AssignedTo': assignee,
    } }), { headers: { 'Content-Type': 'application/json' } })
  })
  const host = await render(t)
  await click(trigger(host))
  assert.equal(host.querySelectorAll('input[type="radio"]').length, 2)
  assert.equal(host.querySelectorAll('input[type="text"], input[type="search"]').length, 0)
  assert.equal(/Created |Value |Priority order/.test(host.textContent!), false)
  assert.equal(host.textContent!.includes('Not estimated'), true)
  const queue = host.querySelector('[role="radiogroup"][aria-label="Available work items"]')!
  for (const [id, type] of [[1, 'Product Backlog Item'], [2, 'Bug']] as const) {
    const row = queue.querySelector(`input[value="${id}"]`)!.closest('label')!
    const typeIcon = row.querySelector(`[role="img"][aria-label="${type}"]`)!
    assert.ok(typeIcon)
    assert.equal(row.querySelector('strong')?.textContent, String(id))
    assert.doesNotMatch(row.textContent!, /#\d|\bpts\b|\bPBI\b|\bBug\b/)
  }
  assert.ok(queue.querySelector('input[value="1"]')!.closest('label')!.textContent!.includes('Effort 8'))
  assert.equal(button(host, 'Assign to Developer').disabled, true)
  await click(host.querySelector('input[value="1"]')!)
  assert.equal(writes.length, 0)
  await click(button(host, 'Assign to Developer'))
  assert.equal(writes.length, 1)
  assert.equal(trigger(host).getAttribute('aria-expanded'), 'false')
  assert.equal(host.querySelectorAll('input[type="radio"]').length, 0)
  assert.equal(document.activeElement === trigger(host), true)
  assert.match(toast().textContent!, /#1 assigned to Developer/)
  assert.equal(host.textContent!.includes('Candidate 1'), true, 'the assigned card joins the board')
  await click(trigger(host))
  assert.equal(host.querySelectorAll('input[type="radio"]').length, 1)
  assert.equal(host.querySelectorAll('input[value="1"]').length, 0)
  await act(async () => host.querySelector('section[aria-label="Quick assign to Developer"]')!
    .dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(trigger(host).getAttribute('aria-expanded'), 'false')
  assert.equal(document.activeElement === trigger(host), true)
  await click(button(toast(), 'Undo'))
  assert.deepEqual(writes[1], [
    { op: 'test', path: '/rev', value: 8 },
    { op: 'remove', path: '/fields/System.AssignedTo' },
  ])
  assert.match(toast().textContent!, /assignment undone/)
  await click(trigger(host))
  assert.ok(host.querySelector('input[value="1"]'), 'the undone assignment returns to the queue')
})

test('Quick assign Undo refuses to clear a newer assignee and reports the conflict', async (t) => {
  let writes = 0
  const newer = { displayName: 'Someone else', uniqueName: 'someone@example.invalid' }
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const writing = init.method === 'PATCH'
    if (writing) writes++
    return Response.json({ id: 1, rev: 7 + writes, fields: {
      'System.Title': 'Candidate 1', 'System.WorkItemType': 'Product Backlog Item', 'System.State': 'Approved',
      'System.IterationPath': 'Project\\S1', 'System.AreaPath': 'Project\\Team',
      'System.AssignedTo': writing ? developer : writes ? newer : undefined,
    } })
  })
  const host = await render(t)
  await click(trigger(host))
  await click(host.querySelector('input[value="1"]')!)
  await click(button(host, 'Assign to Developer'))
  await click(button(toast(), 'Undo'))
  assert.equal(writes, 1, 'undo did not write over the new assignee')
  assert.match(toast().textContent!, /Assigned to changed/)
})

const patchFailures: [string, () => Promise<Response>][] = [
  ['HTTP 403', async () => new Response('private diagnostics', { status: 403 })],
  ['HTTP 401', async () => new Response('private diagnostics', { status: 401 })],
  // Azure DevOps sends a missing-write-scope 401 without CORS headers, so the browser rejects fetch.
  ['a CORS-blocked 401', async () => { throw new TypeError('Failed to fetch') }],
]
for (const [name, patch] of patchFailures) {
  test(`${name} leaves candidates unrefreshed and names the missing PAT scope`, async (t) => {
    t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => init.method === 'PATCH'
      ? patch()
      : new Response(JSON.stringify({ id: 1, rev: 7, fields: {
        'System.WorkItemType': 'Product Backlog Item', 'System.State': 'Approved',
        'System.IterationPath': 'Project\\S1', 'System.AreaPath': 'Project\\Team',
      } }), { headers: { 'Content-Type': 'application/json' } }))
    const host = await render(t)
    await click(trigger(host))
    await click(host.querySelector('input[value="1"]')!)
    await click(button(host, 'Assign to Developer'))
    assert.match(host.querySelector('[role="alert"]')?.textContent ?? '', /Work Items \(Read & write\).*Nothing was assigned/)
    assert.equal(host.querySelectorAll('input[type="radio"]').length, 2, 'an access failure does not refresh the list')
    assert.equal(host.textContent!.includes('assigned to Developer.'), false)
  })
}

const adviceItems = () => [
  makeItem(1, { effort: 8, priority: 1 }),
  makeItem(2, { workItemType: 'Bug', effort: 5, priority: 3 }),
  makeItem(3, { effort: 13, priority: 2 }),
]
const makeAdvice = (overrides: Partial<QuickAssignAdvice> = {}): QuickAssignAdvice => ({
  firstName: 'Dev', state: 'has room for more', daysOff: null, suggestedIds: [1],
  fits: new Map([[1, true], [2, true], [3, false]]), ...overrides,
})

test('advice names the person’s load and days off, suggests fitting work first, and marks priority and fit on each row', async (t) => {
  const asked: string[] = []
  const host = await render(t, {
    initialItems: adviceItems(),
    advise: (key: string) => { asked.push(key); return makeAdvice({ daysOff: 'Out Thu' }) },
  })
  await click(trigger(host))

  assert.equal(asked.includes('developer'), true, 'advice is asked for the board row’s lane')
  assert.match(host.querySelector('section[aria-label="Quick assign to Developer"]')!.textContent!, /Dev has room for more\. Out Thu, already counted\./)
  const suggested = host.querySelector('section[aria-label="Suggested for Dev"]')!
  assert.deepEqual([...suggested.querySelectorAll('input')].map((input) => input.getAttribute('value')), ['1'])
  assert.match(suggested.textContent!, /Priority 1.*Fits/)

  const sprintGroup = host.querySelector('section[aria-label="Sprint S1"]')!
  const rowText = (id: number) => sprintGroup.querySelector(`input[value="${id}"]`)!.closest('label')!.textContent!
  assert.match(rowText(3), /Priority 2.*Wouldn’t fit/)
  assert.match(rowText(2), /Fits/)
  assert.doesNotMatch(rowText(2), /Priority/, 'only priorities 1 and 2 are called out')
  assert.match(host.textContent!, /Fits means it keeps Dev’s open work at or under an even share/)
})

test('a suggested item can be chosen and assigned like any other', async (t) => {
  let writes = 0
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    if (init.method === 'PATCH') writes++
    return new Response(JSON.stringify({ id: 1, rev: 7, fields: {
      'System.Title': 'Candidate 1', 'System.WorkItemType': 'Product Backlog Item', 'System.State': 'Approved',
      'System.IterationPath': 'Project\\S1', 'System.AreaPath': 'Project\\Team',
      ...(init.method === 'PATCH' ? { 'System.AssignedTo': developer } : {}),
    } }), { headers: { 'Content-Type': 'application/json' } })
  })
  const host = await render(t, { initialItems: adviceItems(), advise: () => makeAdvice() })
  await click(trigger(host))
  assert.equal(button(host, 'Assign to Developer').disabled, true)
  await click(host.querySelector('section[aria-label="Suggested for Dev"] input[value="1"]')!)
  assert.equal(button(host, 'Assign to Developer').disabled, false)
  await click(button(host, 'Assign to Developer'))
  assert.equal(writes, 1)
})

test('without advice, or when the plan has no suggestion, Quick assign looks as it always did', async (t) => {
  const plain = await render(t, { initialItems: adviceItems() })
  await click(trigger(plain))
  assert.equal(plain.querySelector('section[aria-label^="Suggested for"]'), null)
  assert.doesNotMatch(plain.textContent!, /Priority|Fits|Wouldn’t fit|already counted/)

  const noSuggestion = await render(t, {
    initialItems: adviceItems(),
    advise: () => makeAdvice({ state: 'has a full plate', suggestedIds: [], fits: new Map([[1, false]]) }),
  })
  await click(noSuggestion.querySelector('[aria-label="Quick assign to Developer"]')!)
  assert.equal(noSuggestion.querySelector('section[aria-label^="Suggested for"]'), null)
  assert.match(noSuggestion.textContent!, /Dev has a full plate\./)
})

test('Sprint view shows unassigned next-sprint work and has no Quick assign action', async (t) => {
  const host = await render(t, {
    lens: 'sprint', showUnassigned: true,
    initialItems: [makeItem(9, { iterationPath: 'Project\\S2', sprintName: 'S2' })],
  })
  assert.equal(host.querySelectorAll('[aria-label^="Quick assign"]').length, 0)
  assert.equal(host.querySelectorAll('[data-column-toggle]').length, 0)
  assert.ok(host.querySelector('[data-card-id="9"]'), 'unassigned next-sprint items still appear in Sprint view')
})

test('a filtered developer with no cards can still open the scoped unassigned queue', async (t) => {
  const host = await render(t, { emptyDeveloper: true })
  assert.equal(Boolean(trigger(host)), true)
  await click(trigger(host))
  assert.equal(host.querySelectorAll('input[type="radio"]').length, 2)
})

test('duplicate submissions are prevented and a late response cannot update a different scope', async (t) => {
  const pending = Promise.withResolvers<Response>()
  let writes = 0
  const fields = {
    'System.Title': 'Candidate 1', 'System.WorkItemType': 'Product Backlog Item', 'System.State': 'Approved',
    'System.IterationPath': 'Project\\S1', 'System.AreaPath': 'Project\\Team',
  }
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    if (init.method === 'PATCH') { writes++; return pending.promise }
    return new Response(JSON.stringify({ id: 1, rev: 7, fields }), { headers: { 'Content-Type': 'application/json' } })
  })
  const host = await render(t)
  await click(trigger(host))
  await click(host.querySelector('input[value="1"]')!)
  await click(button(host, 'Assign to Developer'))
  assert.equal(button(host, 'Assigning...').disabled, true)
  await click(button(host, 'Assigning...'))
  assert.equal(writes, 1)
  await click(button(host, 'Switch scope'))
  await act(async () => pending.resolve(new Response(JSON.stringify({
    id: 1, rev: 8, fields: { ...fields, 'System.AssignedTo': developer },
  }), { headers: { 'Content-Type': 'application/json' } })))
  assert.equal(toast(), null)
  assert.equal(trigger(host).getAttribute('aria-expanded'), 'false')
  await click(trigger(host))
  assert.equal(host.querySelectorAll('input[type="radio"]').length, 2)
})

test('previewing loads only on demand, keeps radio selection and scroll, and Escape returns to the queue before assignment', async (t) => {
  const pending = Promise.withResolvers<WorkItemPreview>()
  const reads: number[] = []
  const assigned: number[] = []
  t.mock.method(engine, 'assignWorkItem', async (_team: unknown, item: WorkItemSummary) => {
    assigned.push(item.id)
    return { ...item, assignedTo: developer }
  })
  const host = await render(t, { previewSource: makePreviewSource(async (id) => { reads.push(id); return pending.promise }) })
  await click(trigger(host))
  const queue = host.querySelector<HTMLElement>('[role="radiogroup"]')!
  const preview = previewButton(host, 2)
  assert.equal(preview.closest('label'), null)
  assert.equal(preview.getAttribute('aria-haspopup'), 'dialog')
  await act(async () => {
    preview.dispatchEvent(new dom.window.MouseEvent('mouseover', { bubbles: true }))
    preview.focus()
  })
  await click(host.querySelector('input[value="1"]')!)
  queue.scrollTop = 120
  assert.deepEqual(reads, [])
  await openPreview(host, 2)
  const dialog = previewDialog()!
  assert.ok(dialog)
  assert.match(dialog.textContent!, /Loading details/)
  assert.deepEqual(reads, [2])
  assert.deepEqual(assigned, [])
  assert.equal(host.querySelector<HTMLInputElement>('input[value="1"]')!.checked, true)
  assert.equal(host.querySelector<HTMLInputElement>('input[value="2"]')!.checked, false)
  assert.ok(dialog.contains(document.activeElement))
  await act(async () => pending.resolve({
    ...makePreview(2, { reproSteps: '<ol><li>Open the file</li><li>Observe the crash</li></ol>', description: '<p>More context</p>' }),
    comments: [{ id: 10, at: '2026-01-01', html: '<p>Useful discussion</p>' }], commentCount: 1,
  }))
  assert.match(dialog.textContent!, /Repro steps.*Open the file.*Description.*More context.*Attachments.*Comments.*Useful discussion.*Links/)
  assert.equal(dialog.querySelectorAll('input, [aria-label^="Edit"]').length, 0)
  assert.equal(dialog.querySelector('a')?.getAttribute('href'), 'https://dev.azure.com/org/Project/_workitems/edit/2')
  await act(async () => document.activeElement!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  assert.equal(previewDialog(), null)
  assert.equal(trigger(host).getAttribute('aria-expanded'), 'true')
  assert.equal(document.activeElement, preview)
  assert.equal(queue.scrollTop, 120)
  assert.deepEqual(reads, [2], 'neither selecting nor reading prefetches another candidate')
  await click(button(host, 'Assign to Developer'))
  assert.deepEqual(assigned, [1])
  assert.equal(trigger(host).getAttribute('aria-expanded'), 'false')
})

test('preview errors can be retried and empty content does not select or assign the candidate', async (t) => {
  let attempts = 0
  const host = await render(t, {
    previewSource: makePreviewSource(async (id) => {
      if (++attempts === 1) throw new Error('Preview could not be read.')
      return makePreview(id)
    }),
  })
  await click(trigger(host))
  await openPreview(host, 2)
  assert.match(previewDialog()!.querySelector('[role="alert"]')!.textContent!, /Preview could not be read/)
  assert.equal(button(host, 'Assign to Developer').disabled, true)
  await click(button(previewDialog()!, 'Retry'))
  assert.match(previewDialog()!.textContent!, /Repro steps are empty/)
  assert.equal(attempts, 2)
  await click(button(previewDialog()!, 'Close'))
  assert.equal(previewDialog(), null)
  assert.equal(document.activeElement, previewButton(host, 2))
  assert.equal(host.querySelector('input:checked'), null)
  assert.equal(host.querySelectorAll('input[type="radio"]').length, 2)
})

for (const change of ['Switch scope', 'Switch developer', 'Close picker']) {
  test(`${change} dismisses the preview and ignores its late response`, async (t) => {
    const pending = Promise.withResolvers<WorkItemPreview>()
    const host = await render(t, { previewSource: makePreviewSource(() => pending.promise) })
    await click(trigger(host))
    await openPreview(host, 2)
    assert.ok(previewDialog())
    await click(button(host, change))
    assert.equal(previewDialog(), null)
    assert.equal(document.activeElement, trigger(host))
    await click(trigger(host))
    await act(async () => pending.resolve(makePreview(2, { reproSteps: '<p>Stale response</p>' })))
    assert.equal(previewDialog(), null)
    assert.doesNotMatch(document.body.textContent!, /Stale response/)
    assert.equal(host.querySelector('input:checked'), null)
  })
}

test('a preview stays open when its candidate leaves the queue, since editing it there can do that', async (t) => {
  const pending = Promise.withResolvers<WorkItemPreview>()
  const host = await render(t, { previewSource: makePreviewSource(() => pending.promise) })
  await click(trigger(host))
  await openPreview(host, 2)
  await click(button(host, 'Remove candidate'))
  assert.ok(previewDialog())
  assert.equal(host.querySelectorAll('input[type="radio"]').length, 1)
  await act(async () => pending.resolve(makePreview(2, { reproSteps: '<p>Late response</p>' })))
  assert.match(previewDialog()!.textContent!, /Late response/)
  await click(button(previewDialog()!, 'Close'))
  assert.equal(previewDialog(), null)
  assert.equal(document.activeElement, button(host, 'Close'), 'focus goes to the picker, as the candidate\'s Preview button is gone')
  assert.equal(host.querySelectorAll('input[type="radio"]').length, 1)
})
