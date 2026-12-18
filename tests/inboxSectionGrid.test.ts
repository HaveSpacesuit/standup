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
const { default: checkmark } = await server.ssrLoadModule('@stratakit/icons/checkmark.svg')
const { InboxSectionGrid } = await server.ssrLoadModule('/src/features/standup/components/InboxSectionGrid.tsx')
const { createInboxSectionBuilder } = await server.ssrLoadModule('/src/features/standup/components/inboxSectionBuilder.tsx')
const { INBOX_SOURCE_META } = await server.ssrLoadModule('/src/features/standup/components/inboxDisplay.ts')
const { trackQuietSections } = await server.ssrLoadModule('/src/features/standup/utils/inboxQuietSections.ts')

const now = Date.now()
const context = { hidden: {}, filter: '', now, limit: 5, headingLevel: 'h3', onRestoreHidden: () => {} }
const section = createInboxSectionBuilder(context)
const renderEntry = (entry: { key: string; value: string }) => createElement('li', { key: entry.key }, entry.value)
const entries = (...values: string[]) => values.map((value, index) => ({ key: `e${index}`, signature: String(index), searchText: value, value }))
const options = { loading: false, error: null, renderEntry }

function inGrid(sections: unknown[], check: (document: Document) => void) {
  const quiet = trackQuietSections(new Set(), sections)
  const html = renderToStaticMarkup(createElement(Root, null, createElement(InboxSectionGrid, { layout: 'cards', sections, quiet })))
  const dom = new JSDOM(html)
  try {
    check(dom.window.document)
  } finally {
    dom.window.close()
  }
}

const sourceIds = (elements: Iterable<Element>) => [...elements].map((element) => element.getAttribute('data-inbox-source'))
const cardIds = (document: Document) => sourceIds(document.querySelectorAll('section[data-inbox-source]'))
const rowIds = (document: Document) => sourceIds(document.querySelectorAll('li[data-inbox-quiet]'))
const getRow = (document: Document, id: string) => document.querySelector(`li[data-inbox-quiet][data-inbox-source="${id}"]`)!
const hasCheck = (row: Element) => [...row.querySelectorAll('use')].some((use) => use.getAttribute('href')?.startsWith(checkmark))

test('sections with something to show stay cards, and the quiet ones follow as rows in their configured order', () => {
  inGrid([
    section('my-prs', entries('PR 481', 'Bug 5120'), options),
    section('to-review', [], options),
    section('triage', [], { ...options, notSetUp: 'Triage is not set up for this team.' }),
    section('queries', [], options),
  ], (document) => {
    assert.deepEqual(cardIds(document), ['my-prs'])
    assert.match(document.querySelector('section[data-inbox-source="my-prs"]')!.textContent!, /PR 481.*Bug 5120/)
    assert.deepEqual(rowIds(document), ['to-review', 'triage', 'queries'])
    const list = document.querySelector('ul[aria-label="Sections with nothing to show"]')!
    const following = document.defaultView!.Node.DOCUMENT_POSITION_FOLLOWING
    assert.ok(document.querySelector('section[data-inbox-source="my-prs"]')!.compareDocumentPosition(list) & following, 'the rows come after the cards')
  })
})

test('a quiet row names its section and links to its page, and marks only a section that looked and found nothing as clear', () => {
  inGrid([section('to-review', [], options), section('triage', [], { ...options, notSetUp: 'Triage is not set up for this team.' })], (document) => {
    const meta = INBOX_SOURCE_META['to-review']
    const clear = getRow(document, 'to-review')
    assert.equal(clear.querySelector('h3')!.textContent, meta.label)
    assert.ok(clear.textContent!.includes(meta.allClear))
    const link = clear.querySelector('a')!
    assert.equal(link.getAttribute('href'), meta.pageHref)
    assert.equal(link.getAttribute('aria-label'), `Open ${meta.pageLabel}`)
    assert.ok(hasCheck(clear))

    const notSetUp = getRow(document, 'triage')
    assert.ok(notSetUp.textContent!.includes('Triage is not set up for this team.'))
    assert.ok(!hasCheck(notSetUp), 'nothing was chosen to look at, so it is not clear')
  })
})

test('when every section is quiet there are only rows', () => {
  inGrid([section('pipelines', [], { ...options, notSetUp: 'No pipelines are watched.' }), section('tests', [], options)], (document) => {
    assert.deepEqual(cardIds(document), [])
    assert.deepEqual(rowIds(document), ['pipelines', 'tests'])
  })
})

test('a section on its first read, one that failed and one with items put away are never folded into rows', () => {
  const withPutAway = createInboxSectionBuilder({ ...context, hidden: { e0: { signature: '0', savedAt: now } } })
  inGrid([
    section('queries', [], { ...options, loading: true }),
    section('pipelines', [], { ...options, error: 'The runs could not be read.' }),
    withPutAway('tests', entries('E2E dropped'), options),
    section('to-review', [], options),
  ], (document) => {
    assert.deepEqual(cardIds(document), ['queries', 'pipelines', 'tests'])
    assert.deepEqual(rowIds(document), ['to-review'])
    assert.ok(document.querySelector('section[data-inbox-source="queries"] [aria-busy="true"]'))
    assert.match(document.querySelector('section[data-inbox-source="pipelines"] [role="alert"]')!.textContent!, /The runs could not be read\./)
    assert.match(document.querySelector('section[data-inbox-source="tests"]')!.textContent!, /Bring back 1 put away/)
  })
})
