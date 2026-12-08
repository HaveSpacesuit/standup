import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'
import type { AdoRequestOptions } from '../src/ado/httpClient'
import type { PipelineRun } from '../src/ado/pipelineRunsApi'

const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false } })
after(() => server.close())
const { loadPipelineRuns, pipelineDefinitionUrl } = await server.ssrLoadModule('/src/ado/pipelineRunsApi.ts')
const { loadPipelineFailure } = await server.ssrLoadModule('/src/ado/pipelineFailureApi.ts')
const { pipelineCalendarWindow, daysInCalendarMonth, groupPipelineDays, describePipelineDay } = await server.ssrLoadModule('/src/features/standup/utils/pipelineCalendar.ts')
const { compareFailureEvidence } = await server.ssrLoadModule('/src/features/standup/utils/pipelineFailureEvidence.ts')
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

test('a post-deployment approval counts on the day the stage deployed, even after rejection or approval weeks later', async () => {
  const deployed = '2026-11-08T23:40:00Z', later = '2026-12-08T10:00:00Z'
  const range = { start: Date.parse('2026-11-08T00:00:00Z'), end: Date.parse('2026-11-09T00:00:00Z') }
  for (const [status, operation, approval, expectedNote] of [
    ['inProgress', 'Pending', 'pending', 'pending'],
    ['notDeployed', 'Rejected', 'rejected', 'rejected'],
    ['failed', 'Rejected', 'rejected', 'rejected'],
    ['succeeded', 'Approved', 'approved', undefined],
  ] as const) {
    const attempt = { id: 37, release: { id: 10 }, releaseEnvironment: { id: 20 }, attempt: 2,
      deploymentStatus: status, operationStatus: operation, lastModifiedOn: later,
      postDeployApprovals: [
        { attempt: 1, status: 'rejected', createdOn: '2026-10-12T12:00:00Z' },
        { attempt: 2, status: approval, createdOn: '2026-11-09T01:00:00Z' },
        { attempt: 2, status: 'approved', createdOn: deployed },
      ],
    }
    const client = { requestPage: async (req: AdoRequestOptions) => ({ data: { value:
      req.params?.maxModifiedTime && String(req.params.maxModifiedTime) < later ? [] : [attempt] }, continuationToken: null }) }
    for (const window of [undefined, range]) {
      const runs: PipelineRun[] = await loadPipelineRuns(client, release, undefined, window)
      assert.deepEqual(runs.map((r) => [r.id, r.outcome, r.finished, r.release?.postApproval]), [
        [37, 'passed', Date.parse(deployed), expectedNote],
      ], `${approval} in ${window ? 'Calendar' : 'Runs'}`)
    }
  }
})

test('only an actual post-deployment approval on this attempt is evidence of a successful deployment', async () => {
  const waiting = { status: 'pending', attempt: 2 }
  const base = { release: { id: 55 }, releaseEnvironment: { id: 118 }, attempt: 2, lastModifiedOn: '2026-12-08T11:00:00Z',
    deploymentStatus: 'inProgress', operationStatus: 'Pending' }
  const rows = [
    { preDeployApprovals: [waiting] },
    {},
    { postDeployApprovals: [{ ...waiting, attempt: 1 }] },
    { postDeployApprovals: [{ status: 'undefined' }] },
    { operationStatus: 'ManualInterventionPending', postDeployApprovals: [waiting] },
    { deploymentStatus: 'failed', operationStatus: 'GateFailed', postDeployApprovals: [{ status: 'rejected' }] },
    { deploymentStatus: 'notDeployed', operationStatus: 'PhaseFailed', postDeployApprovals: [waiting] },
    { deploymentStatus: 'failed', operationStatus: 'Rejected', preDeployApprovals: [{ status: 'rejected' }] },
    { deploymentStatus: 'failed', operationStatus: 'PhaseCanceled', postDeployApprovals: [waiting] },
    { deploymentStatus: 'partiallySucceeded', postDeployApprovals: [waiting] },
    { preDeployApprovals: [waiting], postDeployApprovals: [waiting] },
    { postDeployApprovals: [{ ...waiting, approvalType: 'preDeploy' }] },
    { operationStatus: 'EvaluatingGates', postDeployApprovals: [waiting] },
    { deploymentStatus: 'failed', operationStatus: 'Rejected', postDeployApprovals: [waiting] },
  ]
  const client = { requestPage: async () => ({ data: { value: rows.map((r, i) => ({ ...base, ...r, id: i + 1 })) }, continuationToken: null }) }
  const runs: PipelineRun[] = await loadPipelineRuns(client, release)
  assert.deepEqual(runs.map((r) => [r.id, r.outcome, r.release?.postApproval]), [
    [6, 'failed', undefined], [7, 'failed', undefined], [8, 'failed', undefined], [10, 'warning', 'pending'], [14, 'failed', undefined],
  ])
})

test('recent release results use deployment dates, not a page of newer approval decisions for older attempts', async () => {
  const modified = '2026-12-08T11:00:00Z', old = '2026-11-08T10:00:00Z'
  const base = { release: { id: 1 }, releaseEnvironment: { id: 5 }, lastModifiedOn: modified }
  const rejected = Array.from({ length: 10 }, (_, i) => ({ ...base, id: i + 1, operationStatus: 'Rejected', deploymentStatus: 'failed',
    postDeployApprovals: [{ status: 'rejected', createdOn: old }] }))
  const pending = { ...base, id: 11, operationStatus: 'Pending', deploymentStatus: 'inProgress', startedOn: '2026-12-07T21:00:00Z',
    postDeployApprovals: [{ status: 'pending', createdOn: '0001-01-01T00:00:00' }] }
  const client = { requestPage: async ({ params }: AdoRequestOptions) => {
    if (!params?.minModifiedTime) {
      assert.equal(params?.continuationToken, undefined, 'do not scan the entire unbounded release history')
      return { data: { value: rejected }, continuationToken: 'more' }
    }
    assert.equal(Date.parse(String(params.minModifiedTime)), Date.parse(old))
    return params.continuationToken ? { data: { value: [pending] }, continuationToken: null }
      : { data: { value: rejected }, continuationToken: 'bounded-next' }
  } }
  const runs: PipelineRun[] = await loadPipelineRuns(client, release)
  assert.deepEqual(runs.map((r) => r.id), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
  assert.equal(runs.at(-1)?.finished, Date.parse(pending.startedOn))
  const normal = { requestPage: async ({ params }: AdoRequestOptions) => {
    assert.equal(params?.minModifiedTime, undefined, 'ordinary deployments keep the single-page fast path')
    return { data: { value: rejected.map(({ id }) => ({ ...base, id, deploymentStatus: 'succeeded' })) }, continuationToken: 'unused' }
  } }
  assert.equal((await loadPipelineRuns(normal, release)).length, 10)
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

test('calendar reads every page within completion bounds, including redeployments and pages with only cancellations', async () => {
  const range = { start: Date.parse('2026-12-01T06:00:00Z'), end: Date.parse('2026-12-09T06:00:00Z') }
  for (const watch of [build, release]) {
    const calls: AdoRequestOptions[] = []
    const item = (id: number, time: number, canceled = false) => watch.kind === 'build'
      ? { id, status: 'completed', result: canceled ? 'canceled' : 'succeeded', finishTime: new Date(time).toISOString() }
      : { id, attempt: id, deploymentStatus: canceled ? 'failed' : 'succeeded', operationStatus: canceled ? 'phaseCanceled' : 'phaseSucceeded',
        release: { id: 1 }, releaseEnvironment: { id: 5 }, lastModifiedOn: new Date(time).toISOString() }
    const client = { requestPage: async (req: AdoRequestOptions) => {
      calls.push(req)
      const { params } = req
      assert.equal(params?.[watch.kind === 'build' ? 'minTime' : 'minModifiedTime'], new Date(range.start).toISOString())
      assert.equal(params?.[watch.kind === 'build' ? 'maxTime' : 'maxStartedTime'], new Date(range.end).toISOString())
      if (watch.kind === 'release') {
        assert.equal(params?.definitionEnvironmentId, 31)
        assert.equal(params?.latestAttemptsOnly, false)
      }
      const token = params?.continuationToken
      const value = !token ? [item(20, range.end), ...Array.from({ length: 11 }, (_, i) => item(11 - i, range.start + 1))]
        : token === 'second' ? [item(12, range.start + 1, true)] : [item(1, range.start + 1), item(0, range.start), item(99, range.start - 1)]
      return { data: { value }, continuationToken: !token ? 'second' : token === 'second' ? 'third' : null }
    } }
    const result = await loadPipelineRuns(client, watch, undefined, range) as PipelineRun[]
    assert.deepEqual(result.map((run) => run.id), Array.from({ length: 12 }, (_, i) => i))
    assert.equal(calls.length, 3)
  }
  const stuck = { requestPage: () => ({ data: { value: [] }, continuationToken: 'stuck' }) }
  await assert.rejects(loadPipelineRuns(stuck, build, undefined, range), /repeated the build history continuation token/)
})

test('calendar windows and month slices follow local midnights across DST and year boundaries', () => {
  const previous = process.env.TZ
  process.env.TZ = 'America/Chicago'
  try {
    for (const month of [2, 10]) {
      const day = month === 2 ? 8 : 1
      const now = new Date(2026, month, day, 12).getTime()
      const range = pipelineCalendarWindow(1, now)
      assert.equal(range.start, new Date(2026, month, day).getTime())
      assert.equal(range.end, new Date(2026, month, day + 1).getTime())
      assert.equal((range.end - range.start) / 3_600_000, month === 2 ? 23 : 25)
      const grouped = groupPipelineDays([{ finished: range.end - 1 }, { finished: range.end }])
      assert.deepEqual([...grouped.keys()], [range.start, range.end])
    }
    const range = pipelineCalendarWindow(60, new Date(2027, 0, 3, 10).getTime())
    const dates = [10, 11, 12].flatMap((month) => daysInCalendarMonth(new Date(2026, month, 1).getTime(), range))
    assert.equal(dates.length, 60)
    assert.equal(dates[0], new Date(2026, 10, 5).getTime())
    assert.equal(dates.at(-1), new Date(2027, 0, 3).getTime())
    for (const invalid of [0, -1, 2.5, 1e15, NaN]) assert.throws(() => pipelineCalendarWindow(invalid), /Calendar history/)
    process.env.TZ = 'America/Santiago'
    const sept = pipelineCalendarWindow(10, new Date(2026, 8, 10, 12).getTime())
    assert.deepEqual(daysInCalendarMonth(sept.start, sept), Array.from({ length: 10 }, (_, i) => new Date(2026, 8, i + 1).getTime()))
  } finally {
    if (previous === undefined) delete process.env.TZ
    else process.env.TZ = previous
  }
})

test('one tile counts the entire day; its last finish wins and a mixed day never carries a warning corner', () => {
  for (const [outcomes, failed, corner, status, streak] of [
    [['passed', 'passed'], false, null, 'Passed', 2],
    [['warning', 'passed'], false, 'warning', 'Passed with warnings', 2],
    [['failed', 'failed'], true, null, 'Failing', 2],
    [['failed', 'warning', 'passed'], false, 'mixed', 'Recovered', 2],
    [['warning', 'failed', 'failed'], true, 'mixed', 'Failing', 2],
    [['failed', 'passed', 'failed', 'warning'], false, 'mixed', 'Patchy', 1],
    [['failed', 'passed', 'failed'], true, 'mixed', 'Failing · Patchy', 1],
  ] as const) {
    const day = describePipelineDay(outcomes.map((outcome) => ({ outcome })))
    assert.deepEqual(day.tile, { failed, corner })
    assert.ok(day.summary.startsWith(`${outcomes.length} runs`))
    assert.equal(day.status, status)
    assert.equal(day.streak, streak)
  }
})

test('repeated evidence needs a substantive message at the same path in distinct attempts and must concern the selected day', () => {
  const day = new Date(2026, 2, 8).getTime()
  const runs = [7, 6, 5, 4, 3, 2, 1].map((id) => ({ id, finished: id >= 5 ? day : day - 1 }))
  const detail = (msg: string, location = 'QA / Deploy') => ({ location, messages: [msg, msg] })
  const reports = new Map([
    [7, { details: [detail('GET /ready returned 503'), detail("Bash exited with code '1'.")] }],
    [6, { details: [detail('GET /ready returned 404'), detail("Bash exited with code '1'.")] }],
    [5, { details: [] }], [4, { error: '403' }],
    [3, { details: [detail('GET /ready  returned\n503'), detail('Older recurring error')] }],
    [2, { details: [detail('GET /ready returned 503', 'QA / Verify'), detail('Older recurring error')] }],
    [1, { details: [detail('Process completed with exit code 1.')] }],
  ])
  const { checked, withoutMessage, matches } = compareFailureEvidence(runs, reports, day)
  assert.equal(checked, 6)
  assert.equal(withoutMessage, 2)
  assert.deepEqual(matches, [{ location: 'QA / Deploy', message: 'GET /ready returned 503', runs: [runs[0], runs[4]] }])
})
