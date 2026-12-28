import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { WorkItemEditor } from '../src/features/standup/hooks/useWorkItemEditor.ts'
import type { WorkItemPreviewSource } from '../src/features/standup/hooks/useWorkItemPreview.ts'

for (const name of ['localStorage', 'sessionStorage']) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { configurable: true, value: { getItem: () => null } })
  after(() => {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else Reflect.deleteProperty(globalThis, name)
  })
}

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
  ssr: { noExternal: [/^@stratakit\//] },
})
after(() => server.close())
const { Root } = await server.ssrLoadModule('@stratakit/mui')
const { TeamAssignmentsPage } = await server.ssrLoadModule('/src/features/standup/pages/TeamAssignmentsPage.tsx')
const { WorkItemEditingProvider } = await server.ssrLoadModule('/src/features/standup/components/WorkItemEditing.tsx')
const { useQuickAssign } = await server.ssrLoadModule('/src/features/standup/hooks/useQuickAssign.ts')
const { AdoQueryEngine } = await server.ssrLoadModule('/src/ado/queryEngine.ts')
type PageProps = ComponentProps<typeof import('../src/features/standup/pages/TeamAssignmentsPage.tsx').TeamAssignmentsPage>

const noop = () => {}
const props: PageProps = {
  patConfigured: true,
  colorScheme: 'light',
  quickFilterInput: '',
  onQuickFilterInputChange: noop,
  onQuickFilterClear: noop,
  quickFilterInputRef: { current: null },
  selectedMemberFilter: '',
  memberFilterOptions: [],
  onMemberFilterChange: noop,
  teamOptions: [{
    id: 'team', displayName: 'Team', orgName: 'example-org', projectName: 'example-project',
    areaPath: '', iterationPath: '', teamName: 'Team', repoName: '',
  }],
  selectedTeamId: 'team',
  onTeamChange: noop,
  teamManagementUrl: '',
  onRefresh: noop,
  isTeamDataLoading: false,
  membersError: null,
  workItemsError: null,
  pullRequestBoardItemsError: null,
  assigneesError: null,
  assigneesHistoryWarning: null,
  retryAssigneeHistory: noop,
  members: [],
  workItems: [],
  currentIterationName: 'Sprint',
  changeHighlightsByItemId: {},
  effortFlowPoints: [],
  effortFlowLoading: false,
  sprintForecast: { status: 'unavailable', reason: 'No current-sprint work items match the current filters.' },
  workItemAssignees: {},
  iterationWindow: { current: null, next: null },
  iterationLoading: false,
  tagRules: [],
  onTagRulesChange: noop,
  cardHighlightOptions: { freshDays: 1, staleDays: 7 },
  onCardHighlightOptionsChange: noop,
  projectWorkItemTypes: [],
  projectWorkItemTypesLoading: false,
  includeWorkItemTypes: [],
  onIncludeWorkItemTypesChange: noop,
  sprintFilter: { current: true, next: false, nextNext: false, iterationPaths: [] },
  onSprintFilterChange: noop,
  hideUsersWithNoActivity: false,
  onHideUsersWithNoActivityChange: noop,
  hideUsersWithOnlyStaleDoneWork: false,
  onHideUsersWithOnlyStaleDoneWorkChange: noop,
  teamIterations: [],
  teamIterationsLoading: false,
  teamIterationsError: null,
  journeysByItemId: {},
  rolledOverItemIds: {},
}

function render(overrides: Partial<PageProps> = {}) {
  return renderToStaticMarkup(createElement(Root, null, createElement(TeamAssignmentsPage, { ...props, ...overrides })))
}

test('successful empty board explains the result and suggests recovery', () => {
  const html = render()
  assert.match(html, /role="status"[^>]*>No cards available for this team and sprint selection/)
  assert.match(html, /Try Refresh, choose another team, or adjust sprint, work-item type, and hidden-tag filters in Development options/)
  assert.match(html, /Dates unavailable/)
  assert.match(html, /Days: unavailable/)
  assert.match(html, /Effort flow unavailable for this sprint/)
  assert.doesNotMatch(html, /Loading effort history/)
})

test('hiding inactive users removes only rows without currently visible cards', () => {
  const populated: Partial<PageProps> = {
    members: [
      { id: 'active', displayName: 'Active Member' },
      { id: 'inactive', displayName: 'Inactive Member' },
      { id: 'pr', displayName: 'PR Member' },
    ],
    workItems: [
      { id: 1, title: 'Active work', status: 'Active' },
      { id: 2, title: 'PR-only activity', status: 'Review', kind: 'pull-request' },
      { id: 3, title: 'Unassigned work', status: 'New' },
      { id: 4, title: 'Unknown assignee work', status: 'New' },
    ],
    workItemAssignees: {
      1: { label: 'Active Member', kind: 'team-member' },
      2: { label: 'PR Member', kind: 'team-member' },
      3: { label: 'Unassigned', kind: 'unassigned' },
      4: { label: 'Assignee unavailable', kind: 'history-unavailable' },
    },
  }
  const allMembers = render(populated)
  assert.match(allMembers, /<h2[^>]*>Inactive Member<\/h2>/)

  const activeOnly = render({ ...populated, hideUsersWithNoActivity: true })
  assert.doesNotMatch(activeOnly, /<h2[^>]*>Inactive Member<\/h2>/)
  for (const label of ['Active Member', 'PR Member', 'Unassigned', 'Assignee unavailable']) {
    assert.match(activeOnly, new RegExp(`<h2[^>]*>${label}</h2>`))
  }
  for (const item of populated.workItems!) {
    assert.ok(activeOnly.includes(item.title))
  }

  const filtered = render({
    ...populated, hideUsersWithNoActivity: true, workItems: [populated.workItems![1]],
  })
  assert.doesNotMatch(filtered, /<h2[^>]*>Active Member<\/h2>/)
  assert.match(filtered, /<h2[^>]*>PR Member<\/h2>/)
})

test('inactive row setting respects member selection and retains empty-board guidance', () => {
  const filtered: Partial<PageProps> = {
    members: [{ id: 'active', displayName: 'Active Member' }, { id: 'inactive', displayName: 'Inactive Member' }],
    selectedMemberFilter: 'Active Member',
    memberFilterOptions: ['Active Member', 'Inactive Member'],
    workItems: [{ id: 1, title: 'Active work', status: 'Active' }],
    workItemAssignees: { 1: { label: 'Active Member', kind: 'team-member' } },
    hideUsersWithNoActivity: true,
  }
  assert.match(render(filtered), /<h2[^>]*>Active Member<\/h2>/)
  assert.doesNotMatch(render(filtered), /<h2[^>]*>Inactive Member<\/h2>/)
  assert.match(render({ ...filtered, workItems: [] }), /No cards match your filters/)
})

const staleDoneBoard: Partial<PageProps> = {
  members: [
    { id: 'stale', displayName: 'Stale Member' },
    { id: 'recent', displayName: 'Recent Member' },
    { id: 'mixed', displayName: 'Mixed Member' },
    { id: 'open', displayName: 'Open Member' },
    { id: 'idle', displayName: 'Idle Member' },
  ],
  workItems: [
    { id: 1, title: 'Sprint cleanup finished long ago', status: 'Done' },
    { id: 2, title: 'Merged pull request from long ago', status: 'Done', kind: 'pull-request' },
    { id: 3, title: 'Hotfix finished yesterday', status: 'Done' },
    { id: 4, title: 'Docs finished long ago', status: 'Done' },
    { id: 5, title: 'Docs follow-up in progress', status: 'Active' },
    { id: 6, title: 'Refactor untouched for weeks', status: 'Active' },
    { id: 7, title: 'Unowned task finished long ago', status: 'Done' },
    { id: 8, title: 'Unverified task finished long ago', status: 'Done' },
  ],
  workItemAssignees: {
    1: { label: 'Stale Member', kind: 'team-member' },
    2: { label: 'Stale Member', kind: 'team-member' },
    3: { label: 'Recent Member', kind: 'team-member' },
    4: { label: 'Mixed Member', kind: 'team-member' },
    5: { label: 'Mixed Member', kind: 'team-member' },
    6: { label: 'Open Member', kind: 'team-member' },
    7: { label: 'Unassigned', kind: 'unassigned' },
    8: { label: 'Assignee unavailable', kind: 'history-unavailable' },
  },
  changeHighlightsByItemId: { 1: 'stale', 2: 'stale', 3: 'new', 4: 'stale', 5: 'none', 6: 'stale', 7: 'stale', 8: 'stale' },
}
const staleDoneRowLabels = [
  'Stale Member', 'Recent Member', 'Mixed Member', 'Open Member', 'Idle Member', 'Unassigned', 'Assignee unavailable',
]
const visibleRowLabels = (html: string) =>
  staleDoneRowLabels.filter((label) => new RegExp(`<h2[^>]*>${label}</h2>`).test(html))
const doneColumnCount = (html: string) =>
  html.match(/<h2[^>]*>Done<\/h2>(?:<style[^>]*>[^<]*<\/style>)?<span[^>]*>(\d+)<\/span>/)?.[1]

test('hiding users with only stale done work removes rows whose every card is done and stale', () => {
  const html = render({ ...staleDoneBoard, hideUsersWithNoActivity: true, hideUsersWithOnlyStaleDoneWork: true })
  assert.deepEqual(visibleRowLabels(html), ['Recent Member', 'Mixed Member', 'Open Member'])
  for (const title of [
    'Hotfix finished yesterday', 'Docs finished long ago', 'Docs follow-up in progress', 'Refactor untouched for weeks',
  ]) {
    assert.ok(html.includes(title), title)
  }
  for (const title of [
    'Sprint cleanup finished long ago', 'Merged pull request from long ago',
    'Unowned task finished long ago', 'Unverified task finished long ago',
  ]) {
    assert.ok(!html.includes(title), title)
  }
})

test('stale done rows stay visible unless both hide options are on', () => {
  const everyRow = [...staleDoneRowLabels]
  assert.deepEqual(visibleRowLabels(render(staleDoneBoard)), everyRow)
  assert.deepEqual(
    visibleRowLabels(render({ ...staleDoneBoard, hideUsersWithNoActivity: true })),
    everyRow.filter((label) => label !== 'Idle Member'),
  )
  // A saved stale-done setting has no effect while the no-activity setting is off.
  assert.deepEqual(visibleRowLabels(render({ ...staleDoneBoard, hideUsersWithOnlyStaleDoneWork: true })), everyRow)
})

test('hiding stale done rows does not change column counts', () => {
  const shown = render({ ...staleDoneBoard, hideUsersWithNoActivity: true })
  const hidden = render({ ...staleDoneBoard, hideUsersWithNoActivity: true, hideUsersWithOnlyStaleDoneWork: true })
  assert.equal(doneColumnCount(shown), '6')
  assert.equal(doneColumnCount(hidden), '6')
})

test('a row stays visible until its cards are known to be stale', () => {
  const hideBoth = { ...staleDoneBoard, hideUsersWithNoActivity: true, hideUsersWithOnlyStaleDoneWork: true }
  assert.deepEqual(visibleRowLabels(render({ ...hideBoth, changeHighlightsByItemId: {} })), [
    'Stale Member', 'Recent Member', 'Mixed Member', 'Open Member', 'Unassigned', 'Assignee unavailable',
  ])
})

test('hiding every row explains which setting hid them', () => {
  const onlyStale: Partial<PageProps> = {
    members: [{ id: 'stale', displayName: 'Stale Member' }],
    selectedMemberFilter: 'Stale Member',
    memberFilterOptions: ['Stale Member'],
    workItems: [{ id: 1, title: 'Sprint cleanup finished long ago', status: 'Done' }],
    workItemAssignees: { 1: { label: 'Stale Member', kind: 'team-member' } },
    changeHighlightsByItemId: { 1: 'stale' },
    hideUsersWithNoActivity: true,
  }
  const kept = render(onlyStale)
  assert.match(kept, /<h2[^>]*>Stale Member<\/h2>/)
  assert.doesNotMatch(kept, /All rows are hidden by the Members options/)

  const hidden = render({ ...onlyStale, hideUsersWithOnlyStaleDoneWork: true })
  assert.match(hidden, /role="status"[^>]*>All rows are hidden by the Members options\. Try adjusting them in Development options\./)
  assert.doesNotMatch(hidden, /<h2[^>]*>Stale Member<\/h2>/)
  assert.doesNotMatch(hidden, /Sprint cleanup finished long ago/)
})

test('quick-filter and member-filter empty boards explain how to restore cards', () => {
  for (const filters of [{ quickFilterInput: 'QA_NO_MATCH_987654' }, { selectedMemberFilter: 'Example Member', memberFilterOptions: ['Example Member'] }]) {
    const html = render(filters)
    assert.match(html, /No cards match your filters/)
    assert.match(html, /Clear the quick filter or select All team members to restore cards/)
    assert.doesNotMatch(html, /No cards available for this team/)
  }
  assert.match(render({ quickFilterInput: '   ' }), /No cards available for this team/)
})

test('empty guidance does not replace loading, errors, missing configuration, or populated boards', () => {
  for (const overrides of [
    { isTeamDataLoading: true },
    { membersError: 'Members failed' },
    { workItemsError: 'Work items failed' },
    { assigneesError: 'Assignees failed' },
    { patConfigured: false },
    { teamOptions: [] },
    { workItems: [{ id: 123, title: 'Example', status: 'Active' as const }] },
  ]) {
    assert.doesNotMatch(render(overrides), /No cards (?:available|match your filters)/)
  }
})

test('PR failures show recovery guidance without hiding work-item cards', () => {
  const html = render({
    pullRequestBoardItemsError: 'Azure DevOps rejected access to pull requests.',
    workItems: [{ id: 456, title: 'Keep this work item visible', status: 'Active' }],
  })

  assert.match(html, /Pull request data unavailable/)
  assert.match(html, /role="alert"/)
  assert.match(html, /Check that your Azure DevOps PAT has Code \(Read\) access/)
  assert.match(html, /Keep this work item visible/)
})

test('unavailable assignee history warns and retries without hiding the work item', () => {
  const html = render({
    assigneesHistoryWarning:
      'Work-item history is unavailable for 1 item, so the team assignee could not be verified.',
    workItems: [{ id: 456, title: 'Keep this work item visible', status: 'Active' }],
    workItemAssignees: {
      456: { label: 'Assignee unavailable', kind: 'history-unavailable' },
    },
  })

  assert.match(html, /Assignee history unavailable/)
  assert.match(html, /team assignee could not be verified/)
  assert.match(html, />Retry</)
  assert.match(html, /Keep this work item visible/)
  assert.match(html, /Assignee unavailable/)
})

test('iteration metadata failure identifies the operation, withholds board results, and avoids empty-date fallbacks', () => {
  const html = render({
    teamIterationsError: '503 Service Unavailable: diagnostic detail',
    workItems: [{ id: 456, title: 'Do not show degraded-scope results', status: 'Active' }],
  })

  assert.match(html, /Unable to load team iterations/)
  assert.match(html, /team settings\/iterations request failed/)
  assert.match(html, /Board results are withheld because the sprint selection could not be verified/)
  assert.match(html, />Retry</)
  assert.match(html, /Sprint summary unavailable/)
  assert.doesNotMatch(html, /Do not show degraded-scope results/)
  assert.doesNotMatch(html, /Dates unavailable|Days: unavailable|Effort flow unavailable/)
})

test('work item cards offer View when the page has a preview source, and pull request cards never do', () => {
  const editor: WorkItemEditor = {
    options: { statesFor: () => [], iterations: [], backlogPath: '', members: [], knownTags: [], effortSuggestions: [], tagRules: [] },
    lockedReason: null, canEdit: () => true, canReload: () => true, isBusy: () => false,
    save: async () => true, reload: async () => {}, notify: noop, notifyUndoable: noop, toast: null, dismissToast: noop,
  }
  const previewSource: WorkItemPreviewSource = {
    key: 'development', load: async () => { throw new Error('Rendering never loads a preview.') },
    peek: () => undefined, images: { canLoad: () => false, load: () => null },
  }
  const engine = new AdoQueryEngine('nonfunctional-test-token')
  const board: Partial<PageProps> = {
    members: [{ id: 'dev', displayName: 'Dev Member' }],
    workItems: [
      {
        id: 1, title: 'Fix the toast', status: 'Active', state: 'Active', workItemType: 'Product Backlog Item',
        workItemUrl: 'https://dev.azure.com/example-org/example-project/_workitems/edit/1',
      },
      {
        id: -2, kind: 'pull-request', title: 'Fix the toast', status: 'Review',
        pullRequest: { id: 2, repositoryId: 'repo', repositoryName: 'Repo', title: 'Fix the toast', url: 'https://dev.azure.com/example-org/example-project/_git/Repo/pullrequest/2', status: 'active' },
      },
    ],
    workItemAssignees: { 1: { label: 'Dev Member', kind: 'team-member' }, [-2]: { label: 'Dev Member', kind: 'team-member' } },
  }
  function Page({ source }: { source?: WorkItemPreviewSource }) {
    const quickAssign = useQuickAssign({
      previewSource: source, attentionTags: [], engine, team: props.teamOptions[0], items: [], iterations: [], tagRules: [],
      scopeKey: 'team', onAssigned: noop, onRefresh: noop, notifyUndoable: editor.notifyUndoable,
    })
    return createElement(WorkItemEditingProvider, { editor }, createElement(TeamAssignmentsPage, { ...props, ...board, quickAssign }))
  }
  const renderPage = (source?: WorkItemPreviewSource) => renderToStaticMarkup(createElement(Root, null, createElement(Page, { source })))

  const withSource = renderPage(previewSource)
  assert.deepEqual(withSource.match(/aria-label="View details for [^"]*"/g), ['aria-label="View details for #1"'])
  assert.match(withSource, /aria-label="Actions for PR 2"/, 'the pull request card has actions, but no View')

  const withoutSource = renderPage()
  assert.match(withoutSource, /aria-label="Actions for #1"/)
  assert.doesNotMatch(withoutSource, /View details for/)
})
