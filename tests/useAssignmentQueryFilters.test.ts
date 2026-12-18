import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { act, createElement, useEffect } from 'react'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost/' })
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  IS_REACT_ACT_ENVIRONMENT: true,
})
const { createRoot } = await import('react-dom/client')
const server = await createServer({
  configFile: false,
  server: { middlewareMode: true, ws: false },
})
after(async () => {
  await server.close()
  dom.window.close()
})
const { useAssignmentQueryFilters } = await server.ssrLoadModule('/src/features/standup/hooks/useAssignmentQueryFilters.ts')

test('missing team options keep work-item type dependencies stable across rerenders', async (t) => {
  let effectRuns = 0
  function Probe({ revision }: { revision: number }) {
    const { selectedAssignmentWorkItemTypes } = useAssignmentQueryFilters({
      selectedTeamId: 'new-team',
      teamIterations: [],
    })
    useEffect(() => {
      effectRuns += 1
    }, [selectedAssignmentWorkItemTypes])
    return createElement('span', null, revision)
  }

  const root = createRoot(document.createElement('div'))
  t.after(() => act(() => root.unmount()))
  await act(async () => root.render(createElement(Probe, { revision: 1 })))
  await act(async () => root.render(createElement(Probe, { revision: 2 })))

  assert.equal(effectRuns, 1)
})
