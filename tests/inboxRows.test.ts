import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { act, createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'

const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
  ssr: { noExternal: [/^@stratakit\//] },
})
after(() => server.close())

const { Root } = await server.ssrLoadModule('@stratakit/mui')
const { InboxRow } = await server.ssrLoadModule('/src/features/standup/components/InboxSection.tsx')
const { InboxPullRequestRow } = await server.ssrLoadModule('/src/features/standup/components/InboxPullRequestRow.tsx')
const { InboxTeamGroup } = await server.ssrLoadModule('/src/features/standup/components/InboxTeamGroup.tsx')

const noop = () => {}

test('project sections stay visible when clear, snoozed, or refreshing', async (t) => {
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost/' })
  const globals = {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  for (const [name, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    })
  }
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)
  const team = { id: 'team', displayName: 'Team', orgName: 'org', projectName: 'project', teamName: 'Team', repoName: '', areaPath: '', iterationPath: '' }
  localStorage.setItem('standup:pinned-queries:team', JSON.stringify(['11111111-2222-3333-4444-555555555555']))
  const queryResults = { items: [], query: { name: 'Ready to start' } }
  let finishQuery: () => void = noop
  const queryRead = t.mock.fn(() => Promise.resolve(queryResults))
  const prRead = t.mock.fn(async (_team: unknown, _signal: AbortSignal, _options: { forceRefresh: boolean }) => ({
    items: [], teamId: team.id, currentUserId: 'me', syncedAt: Date.now(),
  }))
  const iterations = t.mock.fn(async () => [])
  const engine = {
    getSavedQueryResults: queryRead,
    getTeamPullRequestInbox: prRead,
    getTeamIterations: iterations,
    getProjectWorkItemStates: async () => [],
    getProjectWorkItemTypes: async () => [],
    getProjectWorkItemStatesByType: async () => ({}),
  }
  try {
    const render = (hidden = {}, filter = '') => act(async () => root.render(createElement(Root, null, createElement(InboxTeamGroup, {
      team, queryEngine: engine, sources: ['queries', 'to-review'], layout: 'cards',
      limit: 5, filter, refreshNonce: 0, hidden, autoRefresh: { enabled: false, minutes: 15 },
      showHeading: true, tagRulesByTeam: {}, assignmentOptionsByTeam: {}, triageSettingsByTeam: {},
      onHide: noop, onRestoreHidden: noop, onStatusChange: noop, onOpenTeamPage: noop,
    }))))
    await render()
    assert.equal(queryRead.mock.callCount(), 1)
    assert.equal(prRead.mock.callCount(), 1)

    const group = dom.window.document.querySelector('[data-inbox-team="team"]')!
    const header = group.querySelector('h2')!.parentElement!
    const assertAllClear = () => {
      assert.equal(header.textContent, 'TeamAll clear')
      assert.ok(header.querySelector('[aria-hidden="true"]'))
      assert.equal(header.querySelector('button'), null)
      assert.deepEqual([...group.querySelectorAll('h3')].map((heading) => heading.textContent), ['Queries', 'To review'])
    }
    assertAllClear()

    const queryButton = group.querySelector<HTMLButtonElement>('button[aria-label="Refresh Queries section"]')!
    queryRead.mock.mockImplementationOnce(() => new Promise<typeof queryResults>((resolve) => {
      finishQuery = () => resolve(queryResults)
    }))
    await act(async () => queryButton.click())
    assert.equal(queryButton.getAttribute('aria-busy'), 'true')
    assert.match(queryButton.closest('section')!.textContent!, /Nothing new in your pinned queries/)
    await act(async () => queryButton.click())
    assert.equal(queryRead.mock.callCount(), 2)
    assert.equal(prRead.mock.callCount(), 1)
    await act(async () => finishQuery())
    assert.equal(queryButton.hasAttribute('aria-busy'), false)

    const prButton = dom.window.document.querySelector<HTMLButtonElement>('button[aria-label="Refresh To review section"]')!
    await act(async () => prButton.click())
    assert.equal(queryRead.mock.callCount(), 2)
    assert.equal(prRead.mock.callCount(), 2)
    assert.deepEqual(prRead.mock.calls[1].arguments[2], { forceRefresh: true })
    assert.equal(iterations.mock.callCount(), 1)

    const now = Date.now()
    await render({ 'queries:7': { signature: '', savedAt: now, until: now + 60_000 } })
    queryRead.mock.mockImplementationOnce(async () => ({
      ...queryResults,
      items: [{ id: 7, title: 'Review accessibility notes' }],
    }))
    await act(async () => queryButton.click())
    assertAllClear()
    assert.match(queryButton.closest('section')!.textContent!, /Bring back 1 put away/)

    await render({}, 'no match')
    assert.equal(header.textContent, 'TeamNothing here matches the quick filter.')
    assert.equal(group.querySelectorAll('h3').length, 2)
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
  }
})

/** The accessible names of the row's buttons and status, in order. */
function rowTools(element: unknown) {
  const dom = new JSDOM(renderToStaticMarkup(createElement(Root, null, createElement('ul', null, element))))
  const group = dom.window.document.querySelector('.inbox-row-tools')!
  const tools = [...group.querySelectorAll('button, a, [role="status"]')].map((node) => node.getAttribute('aria-label') ?? node.textContent)
  const pressed = group.querySelector('[aria-pressed]') !== null
  dom.window.close()
  return { label: group.getAttribute('aria-label'), tools, pressed }
}

test('every Inbox row ends with Refresh, Snooze until tomorrow and More, after any quick action', () => {
  const plain = rowTools(createElement(InboxRow, { itemLabel: 'work item 7', onHide: noop, refresh: { busy: false, onRefresh: noop } }, 'Body'))
  assert.equal(plain.label, 'Actions for work item 7')
  assert.deepEqual(plain.tools, ['Refresh work item 7', 'Snooze work item 7 until tomorrow', 'More actions for work item 7'])

  const quick = rowTools(createElement(InboxRow, {
    itemLabel: 'pipeline Nightly',
    onHide: noop,
    refresh: { busy: true, onRefresh: noop },
    quickAction: createElement('a', { href: 'https://example.test/run', 'aria-label': 'Open run' }),
  }, 'Body'))
  assert.deepEqual(quick.tools, ['Open run', 'Refreshing pipeline Nightly…', 'Snooze pipeline Nightly until tomorrow', 'More actions for pipeline Nightly'])
})

test('a pull request row offers its quick action as an icon, and To review keeps waiting for updates out of the row', () => {
  const pr = {
    id: 481,
    title: 'Add settings',
    url: 'https://example.test/pr/481',
    repositoryName: 'Portal',
    targetBranch: 'main',
    isDraft: false,
    linkedWorkItems: [],
    summary: {},
  }
  const entry = (canComplete: boolean) => ({
    key: `to-review:${canComplete}`,
    signature: '',
    searchText: '',
    value: {
      pr,
      soleBlocker: [],
      step: { text: 'Updated since your review', tone: 'neutral', iconHref: '', queueChecks: [], canComplete, reviewWait: 'offer' },
    },
  })
  const actions = { onQueue: noop, onPublish: noop, onLoadMergeStrategies: noop, onComplete: noop }
  const row = (canComplete: boolean) => rowTools(createElement(InboxPullRequestRow, {
    entry: entry(canComplete),
    team: { orgName: 'org', projectName: 'project' },
    actions,
    reloading: false,
    onReload: noop,
    onReviewWait: noop,
    onHide: noop,
  }))

  const review = row(false)
  assert.deepEqual(review.tools, ['Refresh PR 481', 'Snooze PR 481 until tomorrow', 'More actions for PR 481'])
  assert.equal(review.pressed, false, 'Wait for more updates is in the menu, not a toggle in the row')

  assert.deepEqual(row(true).tools, ['Complete PR 481', 'Refresh PR 481', 'Snooze PR 481 until tomorrow', 'More actions for PR 481'])
})
