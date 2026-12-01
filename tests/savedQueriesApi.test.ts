import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { fetchSavedQueryLinks, fetchSavedQueryNames, fetchSavedQueryResults, parseSavedQueryReference, searchSavedQueries } =
  await server.ssrLoadModule('/src/ado/savedQueriesApi.ts')
type AdoRequestOptions = import('../src/ado/httpClient').AdoRequestOptions
type AdoRequestClient = import('../src/ado/httpClient').AdoRequestClient

const queryId = '12345678-1234-1234-1234-123456789abc'
const team = { orgName: 'saved-query-api-test', projectName: 'Cases' }

function createClient(respond: (options: AdoRequestOptions) => unknown) {
  const requests: AdoRequestOptions[] = []
  const client: AdoRequestClient = {
    async request<T>(options: AdoRequestOptions) {
      requests.push(options)
      return respond(options) as T
    },
    async requestPage<T>(options: AdoRequestOptions) {
      requests.push(options)
      return { data: respond(options) as T, continuationToken: null }
    },
  }
  return { client, requests }
}

test('searches query names server-side instead of listing the folder tree beyond the depth ADO allows', async () => {
  const { client, requests } = createClient(() => ({
    hasMore: true,
    value: [
      { id: 'folder-id', name: 'Service Cases', path: 'Shared Queries/Service Cases', isFolder: true, hasChildren: true },
      { id: queryId, name: 'Service Cases', path: 'My Queries/Team/Service Cases', queryType: 'flat', isPublic: false },
      { id: 'tree-id', name: 'Service Cases tree', path: 'Shared Queries/Support/Service Cases tree', queryType: 'tree', isPublic: true },
    ],
  }))

  const result = await searchSavedQueries(client, team, ' Service Cases\n')
  assert.equal(requests.length, 1)
  assert.equal(requests[0].path, '/Cases/_apis/wit/queries')
  assert.deepEqual(requests[0].params, { '$filter': 'Service Cases', '$top': 50, '$expand': 'all' })
  assert.equal(result.hasMore, true)
  assert.deepEqual(result.queries.map((query: { id: string; queryType: string; isMine: boolean }) =>
    [query.id, query.queryType, query.isMine]), [[queryId, 'flat', true], ['tree-id', 'tree', false]])

  assert.deepEqual(await searchSavedQueries(client, team, '  '), { queries: [], hasMore: false })
  assert.equal(requests.length, 1)
})

test('names pinned queries by ID and leaves out only the ones that cannot be read', async () => {
  const missingId = '87654321-4321-4321-4321-cba987654321'
  const { client, requests } = createClient((options) => {
    if (options.path.endsWith(missingId)) throw new Error('Saved query not found (HTTP 404)')
    return { id: queryId, name: 'Service cases', path: 'Shared Queries/Support/Deep/Service cases' }
  })

  const result = await fetchSavedQueryNames(client, team, [queryId, missingId, queryId])
  assert.deepEqual(result, { names: { [queryId]: 'Service cases' }, error: 'Saved query not found (HTTP 404)' })
  assert.equal(requests.length, 2)
  assert.ok(requests.every((request) => request.params?.['$depth'] === undefined))
})

test('runs a flat query with its columns and preserves ADO result ordering', async () => {
  const { client, requests } = createClient((options) => {
    if (options.path.endsWith(`/_apis/wit/queries/${queryId}`)) {
      return {
        id: queryId,
        name: 'Service cases',
        path: 'Shared Queries/Service cases',
        queryType: 'flat',
      }
    }
    if (options.path.endsWith(`/_apis/wit/wiql/${queryId}`)) {
      return {
        queryType: 'flat',
        columns: [
          { name: 'ID', referenceName: 'System.Id' },
          { name: 'State', referenceName: 'System.State' },
          { name: 'Customer', referenceName: 'Custom.Customer' },
        ],
        workItems: [{ id: 2 }, { id: 1 }],
      }
    }
    if (options.path === '/_apis/wit/workitemicons') return { value: [] }
    if (options.path === '/_apis/wit/workitemsbatch') {
      const ids = (options.body as { ids: number[] }).ids
      return {
        value: ids.map((id) => ({
          id,
          fields: {
            'System.Title': `Case ${id}`,
            'System.State': id === 2 ? 'Active' : 'New',
            'System.WorkItemType': 'Issue',
            'Custom.Customer': `Customer ${id}`,
          },
        })),
      }
    }
    throw new Error(`Unexpected request: ${options.path}`)
  })

  const result = await fetchSavedQueryResults(client, team, queryId)
  assert.deepEqual(result.items.map((item) => item.id), [2, 1])
  assert.deepEqual(result.columns.map((column) => column.referenceName), ['System.Id', 'System.State', 'Custom.Customer'])
  assert.equal(result.items[0].queryFields['Custom.Customer'], 'Customer 2')
  assert.equal(requests.find((request) => request.path.endsWith(`/_apis/wit/wiql/${queryId}`))?.params?.['$top'], 20_001)
})

test('rejects tree queries rather than treating linked results as a flat list', async () => {
  const { client } = createClient((options) => {
    if (options.path.endsWith(`/_apis/wit/queries/${queryId}`)) {
      return { id: queryId, name: 'Tree query', path: 'Shared Queries/Tree query', queryType: 'tree' }
    }
    if (options.path.endsWith(`/_apis/wit/wiql/${queryId}`)) {
      return { queryType: 'tree', workItems: [{ id: 1 }] }
    }
    throw new Error(`Unexpected request: ${options.path}`)
  })

  await assert.rejects(fetchSavedQueryResults(client, team, queryId), /Only flat-list queries/)
})

test('parses only query IDs from the selected project', () => {
  assert.equal(parseSavedQueryReference(
    `https://dev.azure.com/${team.orgName}/${team.projectName}/_queries/query/${queryId}`,
    team,
  ), queryId)
  assert.throws(
    () => parseSavedQueryReference(`https://dev.azure.com/another-org/${team.projectName}/_queries/query/${queryId}`, team),
    /not in saved-query-api-test\/Cases/,
  )
})

test('loads linked work item summaries without treating hyperlinks as work items', async () => {
  const { client } = createClient((options) => {
    if (options.path === '/_apis/wit/workitems') {
      return {
        value: [{
          id: 1,
          relations: [
            { rel: 'System.LinkTypes.Related', url: `https://dev.azure.com/${team.orgName}/_apis/wit/workItems/2` },
            { rel: 'Hyperlink', url: 'https://example.com/help' },
          ],
        }],
      }
    }
    if (options.path === '/_apis/wit/workitemsbatch') {
      return {
        value: [{
          id: 2,
          fields: {
            'System.Title': 'Related issue',
            'System.WorkItemType': 'Bug',
            'System.State': 'Active',
          },
        }],
      }
    }
    throw new Error(`Unexpected request: ${options.path}`)
  })

  assert.deepEqual(await fetchSavedQueryLinks(client, team, [1]), {
    1: [{ id: 2, parentId: undefined, title: 'Related issue', workItemType: 'Bug', state: 'Active', relation: 'System.LinkTypes.Related' }],
  })
})
