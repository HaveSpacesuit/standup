import './stratakitNodeGlobals.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { JSDOM } from 'jsdom'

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
const { default: issueReportIcon } = await server.ssrLoadModule('@stratakit/icons/issue-report.svg')
const { default: gitMergeIcon } = await server.ssrLoadModule('@stratakit/icons/git-merge.svg')
const { default: chartLineIcon } = await server.ssrLoadModule('@stratakit/icons/chart-line.svg')
const { default: scriptStatusIcon } = await server.ssrLoadModule('@stratakit/icons/script-status.svg')
const { default: binderIcon } = await server.ssrLoadModule('@stratakit/icons/binder.svg')
const { default: userIcon } = await server.ssrLoadModule('@stratakit/icons/user.svg')
const { AppNavigationRail } = await server.ssrLoadModule('/src/features/standup/components/AppNavigationRail.tsx')

const noop = () => {}

// renderToStaticMarkup escapes attribute values, so undo that before comparing against the raw icon href.
const unescapeAttribute = (value: string) => value
  .replaceAll('&#x27;', "'")
  .replaceAll('&quot;', '"')
  .replaceAll('&lt;', '<')
  .replaceAll('&gt;', '>')
  .replaceAll('&amp;', '&')

function renderNavigation(activeView: string) {
  return renderToStaticMarkup(createElement(Root, null, createElement(AppNavigationRail, {
    activeView,
    colorScheme: 'light',
    onToggleColorScheme: noop,
    patConfigured: true,
    patValue: '',
    onPatSave: noop,
    onPatClear: noop,
    onExportTeamData: noop,
    onImportTeamData: noop,
    selectedTeamId: '',
    teamProfiles: [],
    onTeamProfilesChange: noop,
    patCreationUrl: '',
  })))
}

function renderNavigationAnchors(activeView: string) {
  const anchors = renderNavigation(activeView).matchAll(/<a ([^>]*)>(.*?NavigationRailItemActionLabel">([^<]*)<\/span>)<\/a>/g)
  return [...anchors].map(([, attributes, content, label]) => ({
    label,
    href: /href="([^"]*)"/.exec(attributes)?.[1],
    active: /aria-current="true"/.test(attributes),
    icon: unescapeAttribute(/<use href="([^"]*)"/.exec(content)?.[1] ?? ''),
  }))
}

test('the navigation rail shows ADO Team Explorer with the binder icon', () => {
  const dom = new JSDOM(renderNavigation('development'))
  try {
    const icon = dom.window.document.querySelector('svg[aria-label="ADO Team Explorer"]')
    assert.ok(icon)
    assert.equal(icon.querySelector('use')?.getAttribute('href'), `${binderIcon}#icon-large`)
    assert.ok([...dom.window.document.querySelectorAll('p')].some((node) => node.textContent === 'ADO Team Explorer'))
    assert.doesNotMatch(dom.window.document.body.textContent!, /Standup Check In/)
  } finally {
    dom.window.close()
  }
})

test('the initial window title and favicon use the ADO Team Explorer branding', () => {
  const dom = new JSDOM(readFileSync(new URL('../index.html', import.meta.url), 'utf8'))
  const favicon = new JSDOM(readFileSync(new URL('../public/favicon.svg', import.meta.url), 'utf8'), { contentType: 'image/svg+xml' })
  const binder = new JSDOM(readFileSync(new URL(import.meta.resolve('@stratakit/icons/binder.svg')), 'utf8'), { contentType: 'image/svg+xml' })
  try {
    assert.equal(dom.window.document.title, 'ADO Team Explorer')
    assert.equal(dom.window.document.querySelector('link[rel="icon"]')?.getAttribute('href'), '/favicon.svg')
    const svg = favicon.window.document.documentElement
    assert.equal(svg.getAttribute('viewBox'), '0 0 16 16')
    assert.equal(svg.querySelector('use')?.getAttribute('href'), '#icon')
    assert.equal(svg.querySelector('#icon path')?.getAttribute('d'), binder.window.document.querySelector('#icon path')?.getAttribute('d'))
  } finally {
    dom.window.close()
    favicon.window.close()
    binder.window.close()
  }
})

test('the navigation rail leads with the Inbox, then My assignments, and places team pull requests between Queries and Backlog', () => {
  assert.deepEqual(
    renderNavigationAnchors('development').map(({ label, href }) => [label, href]),
    [
      ['Inbox', '#inbox'],
      ['My assignments', '#assignments'],
      ['Development', '#development'],
      ['Quality Assurance', '#qa-activity'],
      ['Triage', '#triage'],
      ['Queries', '#queries'],
      ['Pull requests', '#pull-requests'],
      ['Backlog', '#backlog'],
      ['Sprint planning', '#sprint-planning'],
      ['Tests', '#tests'],
      ['Pipelines', '#pipelines'],
    ],
  )
})

test('each navigation rail link names its page in the window title', async () => {
  const { getAppViewTitle } = await server.ssrLoadModule('/src/features/standup/hooks/useAppNavigation.ts')
  for (const { label, href } of renderNavigationAnchors('development')) {
    assert.equal(getAppViewTitle(href!.slice(1)), `ADO Team Explorer | ${label}`)
  }
})

test('the My assignments link uses the user icon, carries no badge, and is active on its page', () => {
  const assignments = renderNavigationAnchors('assignments').find(({ label }) => label === 'My assignments')
  assert.equal(assignments?.icon, `${userIcon}#icon-large`)
  assert.equal(assignments?.active, true)
  assert.equal(renderNavigation('assignments').includes('MuiBadge'), false)
})

test('the Pull requests link uses the git-merge icon and is active on its page', () => {
  const pullRequests = renderNavigationAnchors('pull-requests').find(({ label }) => label === 'Pull requests')
  assert.equal(pullRequests?.icon, `${gitMergeIcon}#icon-large`)
  assert.equal(pullRequests?.active, true)
})

test('the Backlog link uses the issue-report (bug) icon', () => {
  const backlog = renderNavigationAnchors('development').find(({ label }) => label === 'Backlog')
  assert.equal(backlog?.icon, `${issueReportIcon}#icon-large`)
})

test('the Tests link uses the chart-line icon', () => {
  const tests = renderNavigationAnchors('tests').find(({ label }) => label === 'Tests')
  assert.equal(tests?.icon, `${chartLineIcon}#icon-large`)
})

test('the Pipelines link uses the script-status icon', () => {
  const pipelines = renderNavigationAnchors('pipelines').find(({ label }) => label === 'Pipelines')
  assert.equal(pipelines?.icon, `${scriptStatusIcon}#icon-large`)
  assert.equal(pipelines?.active, true)
})

test('the Backlog link is the only active link while the backlog view is shown', () => {
  const anchors = renderNavigationAnchors('backlog')
  assert.deepEqual(anchors.filter(({ active }) => active).map(({ label }) => label), ['Backlog'])
})

test('the Triage link is the only active link while the triage view is shown', () => {
  assert.deepEqual(renderNavigationAnchors('triage').filter(({ active }) => active).map(({ label }) => label), ['Triage'])
})

test('the Backlog link is not active on the other views', () => {
  for (const view of ['development', 'qa-activity', 'triage', 'tests']) {
    const backlog = renderNavigationAnchors(view).find(({ label }) => label === 'Backlog')
    assert.equal(backlog?.active, false, `${view} should not mark Backlog active`)
  }
})
