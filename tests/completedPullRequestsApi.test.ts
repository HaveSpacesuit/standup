import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { fetchCompletedPullRequests } = await server.ssrLoadModule('/src/ado/completedPullRequestsApi.ts')

const team = { orgName: 'completed-pr-test', projectName: 'My Project' }
const since = new Date('2025-03-04T00:00:00Z')

test('completed pull requests are read project-wide by their author and close time, keeping those completed since then', async () => {
  const calls: Array<{ method?: string; path: string; params?: Record<string, unknown> }> = []
  const client = {
    async request<T>(options: { method?: string; path: string; params?: Record<string, unknown> }): Promise<T> {
      calls.push(options)
      return {
        value: [
          { pullRequestId: 1, title: ' Add inbox ', status: 'completed', closedDate: '2025-03-05T10:00:00Z', closedBy: { displayName: 'Grace', uniqueName: 'grace@example.com' } },
          { pullRequestId: 2, status: 'completed', closedDate: '2025-03-04T00:00:00Z' },
          { pullRequestId: 3, title: 'Closed too early', status: 'completed', closedDate: '2025-03-03T23:59:59Z' },
          { pullRequestId: 4, title: 'Abandoned', status: 'abandoned', closedDate: '2025-03-05T10:00:00Z' },
          { pullRequestId: 5, title: 'No close time', status: 'completed' },
          { title: 'No ID', status: 'completed', closedDate: '2025-03-05T10:00:00Z' },
        ],
      } as T
    },
  }

  const result = await fetchCompletedPullRequests(client, team, 'me-id', since)

  assert.deepEqual(result, [
    { id: 1, title: 'Add inbox', closedAt: '2025-03-05T10:00:00Z', closedBy: { displayName: 'Grace', uniqueName: 'grace@example.com', imageUrl: undefined } },
    { id: 2, title: 'Pull Request 2', closedAt: '2025-03-04T00:00:00Z' },
  ])
  assert.equal(calls.length, 1)
  assert.equal(calls[0].method, 'GET')
  assert.equal(calls[0].path, '/My%20Project/_apis/git/pullrequests')
  assert.deepEqual(calls[0].params, {
    'api-version': '7.1',
    'searchCriteria.status': 'completed',
    'searchCriteria.creatorId': 'me-id',
    'searchCriteria.queryTimeRangeType': 'closed',
    'searchCriteria.minTime': '2025-03-04T00:00:00.000Z',
    '$top': 100,
  })
})
