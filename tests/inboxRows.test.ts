import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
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

const noop = () => {}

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
