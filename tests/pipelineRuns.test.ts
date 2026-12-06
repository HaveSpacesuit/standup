import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { AdoRequestOptions } from '../src/ado/httpClient'
import type { PipelineRun } from '../src/ado/pipelineRunsApi'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { loadPipelineRuns, pipelineDefinitionUrl } = await server.ssrLoadModule('/src/ado/pipelineRunsApi.ts')
const { loadPipelineFailure } = await server.ssrLoadModule('/src/ado/pipelineFailureApi.ts')
const build = { orgName: 'example', projectName: 'Example Project', kind: 'build', definitionId: 7 }
const release = { ...build, kind: 'release', stageName: 'QA', stageDefinitionId: 31 }

test('build history pages past cancellations, deduplicates runs, and stops once ten completed results are known', async () => {
  const requests: AdoRequestOptions[] = []
  const item = (id: number, result: string) => ({ id, result, status: 'completed', finishTime: new Date(id * 86400000).toISOString() })
  const client = { requestPage: async (options: AdoRequestOptions) => {
    requests.push(options)
    return options.params?.continuationToken
      ? { data: { value: [item(13, 'partiallySucceeded'), ...Array.from({ length: 10 }, (_, i) => item(12 - i, 'succeeded'))] }, continuationToken: 'unused' }
      : { data: { value: [item(16, 'canceled'), { ...item(15, 'failed'), status: 'inProgress' }, item(14, 'failed'), item(13, 'partiallySucceeded')] }, continuationToken: 'next' }
  } }
  const runs: PipelineRun[] = await loadPipelineRuns(client, build)
  assert.deepEqual(runs.map(({ id }) => id), [5, 6, 7, 8, 9, 10, 11, 12, 13, 14])
  assert.deepEqual(runs.slice(-2).map(({ outcome }) => outcome), ['warning', 'failed'])
  assert.equal(requests.length, 2)
  assert.equal(requests[1].params?.continuationToken, 'next')
  assert.equal(requests[0].params?.queryOrder, 'finishTimeDescending')
  assert.equal(requests[0].params?.minTime, undefined, 'infrequent builds have no date cutoff')
  assert.equal(runs.at(-1)?.url, 'https://dev.azure.com/example/Example%20Project/_build/results?buildId=14')
  assert.equal(pipelineDefinitionUrl(build), 'https://dev.azure.com/example/Example%20Project/_build?definitionId=7&view=runs')
})

test('classic release watches distinguish failures, warnings and cancellations, link to their definition and inspect only the requested redeployment', async () => {
  const client = {
    requestPage: async (options: AdoRequestOptions) => {
      assert.equal(options.host, 'vsrm.dev.azure.com')
      assert.equal(options.params?.definitionEnvironmentId, 31)
      assert.equal(options.params?.latestAttemptsOnly, false)
      return { data: { value: [
        ['notDeployed', 'PhaseFailed'], ['inProgress', 'phaseInProgress'], ['failed', 'phaseCanceled'], ['failed', 'canceled'],
        ['partiallySucceeded', 'phasePartiallySucceeded'], ['succeeded', 'approved'],
      ].map(([deploymentStatus, operationStatus], i) => ({ id: 100 + i, release: { id: 55 }, releaseEnvironment: { id: 118 },
        deploymentStatus, operationStatus, attempt: i + 1, lastModifiedOn: `2026-01-01T0${i}:00:00Z` })) }, continuationToken: null }
    },
    request: async (options: AdoRequestOptions) => {
      assert.equal(options.host, 'vsrm.dev.azure.com')
      assert.equal(options.path, '/Example%20Project/_apis/release/releases/55/environments/118')
      assert.equal(options.params?.$expand, 'tasks')
      return { name: 'QA', deploySteps: [
        { deploymentId: 104, issues: [{ issueType: 'error', message: 'From a later attempt' }] },
        { deploymentId: 100, releaseDeployPhases: [{ name: 'Promote', status: 'failed', deploymentJobs: [{ tasks: [
          { name: 'Upload', status: 'failure', issues: [{ issueType: 'Error', message: 'Artifact not found' }, { issueType: 'warning', message: 'Unrelated warning' }] },
        ] }] }] },
      ] }
    },
  }
  const runs: PipelineRun[] = await loadPipelineRuns(client, release)
  assert.deepEqual(runs.map(({ id, outcome }) => [id, outcome]), [[100, 'failed'], [104, 'warning'], [105, 'passed']])
  assert.match(runs[0].url, /releaseId=55&environmentId=118/)
  assert.equal(pipelineDefinitionUrl(release), 'https://dev.azure.com/example/Example%20Project/_release?definitionId=7&_a=releases')
  assert.deepEqual(await loadPipelineFailure(client, release, runs[0]), [{ location: 'QA / Promote / Upload', messages: ['Artifact not found'] }])
  assert.deepEqual(await loadPipelineFailure(client, release, { ...runs[0], id: 200, release: { ...runs[0].release, attempt: 7 } }), [])
})

test('build failure details identify the stage, job and task; warnings and redundant parent failures are omitted', async () => {
  const client = { request: async (options: AdoRequestOptions) => {
    assert.equal(options.path, '/Example%20Project/_apis/build/builds/44/timeline')
    return { records: [
      { id: 'task', parentId: 'job', name: 'Compile', result: 'failed', issues: [{ type: 'error', message: 'Entry point missing' }] },
      { id: 'stage', name: 'Package', result: 'failed' },
      { id: 'job', parentId: 'stage', name: 'Linux', result: 'failed' },
      { id: 'warnings', name: 'Lint', result: 'succeededWithIssues', issues: [{ type: 'warning', message: 'Deprecation' }] },
      { id: 'stage2', name: 'Publish', result: 'failed' },
    ] }
  } }
  assert.deepEqual(await loadPipelineFailure(client, build, { id: 44 }), [
    { location: 'Package / Linux / Compile', messages: ['Entry point missing'] }, { location: 'Publish', messages: [] },
  ])
})
