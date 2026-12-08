import type { AdoRequestClient } from './httpClient'
import { historyPages } from './historyPages'
import type { TestPipeline } from '../features/standup/utils/testPipelines'

export type RunOutcome = 'passed' | 'warning' | 'failed'
export type PipelineRun = {
  id: number
  finished: number
  outcome: RunOutcome
  url: string
  name: string
  release?: { id: number; environmentId: number; attempt?: number }
}
export type RunHistory = { watch: TestPipeline; runs: PipelineRun[]; error: string | null }
/** Inclusive local-day start and exclusive end, expressed as instants for ADO. */
export type PipelineWindow = { start: number; end: number }
export const RECENT_RUNS = 10
export const OUTCOME_LABELS: Record<RunOutcome, string> = {
  passed: 'Passed', warning: 'Passed with warnings', failed: 'Failed',
}

type Deployment = {
  id: number; release: { id: number; name?: string }; releaseEnvironment: { id: number }; attempt?: number
  deploymentStatus: string; operationStatus?: string; lastModifiedOn: string
}
type Build = { id: number; finishTime?: string; status: string; result?: string; buildNumber?: string }

const projectUrl = (watch: TestPipeline) => `https://dev.azure.com/${encodeURIComponent(watch.orgName)}/${encodeURIComponent(watch.projectName)}`

export function pipelineDefinitionUrl(watch: TestPipeline): string {
  return watch.kind === 'build' ? `${projectUrl(watch)}/_build?definitionId=${watch.definitionId}&view=runs`
    : `${projectUrl(watch)}/_release?definitionId=${watch.definitionId}&_a=releases`
}

function outcome(status: string | undefined): RunOutcome | null {
  switch (status?.toLowerCase()) {
    case 'succeeded': return 'passed'
    case 'partiallysucceeded': return 'warning'
    case 'failed': return 'failed'
    case 'canceled': case 'cancelled': case 'notdeployed': case 'inprogress': case 'none': return null
    default: throw new Error(`Unexpected Azure DevOps run result: ${status ?? '(missing)'}.`)
  }
}

function finishTime(date: string | undefined): number {
  const finished = Date.parse(date ?? '')
  if (!Number.isFinite(finished)) throw new Error('Azure DevOps returned a completed run without a valid completion date.')
  return finished
}

async function* runPages(client: AdoRequestClient, watch: TestPipeline, signal?: AbortSignal, range?: PipelineWindow): AsyncGenerator<PipelineRun[]> {
  const project = encodeURIComponent(watch.projectName)
  const base = projectUrl(watch)
  const top = range ? 100 : RECENT_RUNS
  const min = range && new Date(range.start).toISOString()
  const max = range && new Date(range.end).toISOString()
  if (watch.kind === 'build') {
    for await (const builds of historyPages<Build>(client, {
      orgName: watch.orgName, path: `/${project}/_apis/build/builds`, signal,
      params: { definitions: watch.definitionId, statusFilter: 'completed', queryOrder: 'finishTimeDescending', '$top': top, minTime: min, maxTime: max },
    }, 'build')) {
      yield builds.flatMap((build) => {
        if (build.status !== 'completed') return []
        const result = outcome(build.result)
        return result ? [{ id: build.id, finished: finishTime(build.finishTime), outcome: result,
          name: build.buildNumber || `Build ${build.id}`, url: `${base}/_build/results?buildId=${build.id}` }] : []
      })
    }
  } else {
    if (!watch.stageDefinitionId) throw new Error('Select a deployment stage for this release watch.')
    for await (const deployments of historyPages<Deployment>(client, {
      orgName: watch.orgName, host: 'vsrm.dev.azure.com', path: `/${project}/_apis/release/deployments`,
      params: { definitionId: watch.definitionId, definitionEnvironmentId: watch.stageDefinitionId,
        latestAttemptsOnly: false, queryOrder: 'descending', '$top': top, minModifiedTime: min, maxModifiedTime: max },
      signal,
    }, 'deployment')) {
      yield deployments.flatMap((deployment) => {
        // Some failed deployments report "notDeployed"; canceled deployments can report "failed".
        const op = deployment.operationStatus?.toLowerCase()
        if (deployment.deploymentStatus?.toLowerCase() === 'inprogress' || op === 'canceled' || op === 'phasecanceled' || op === 'cancelling') return []
        const result = op === 'phasefailed' || op === 'gatefailed' || op === 'rejected' ? 'failed' : outcome(deployment.deploymentStatus)
        if (!result) return []
        const release = { id: deployment.release.id, environmentId: deployment.releaseEnvironment.id, attempt: deployment.attempt }
        return [{ id: deployment.id, finished: finishTime(deployment.lastModifiedOn), outcome: result, release,
          name: `${deployment.release.name || `Release ${release.id}`}${deployment.attempt ? ` · Attempt ${deployment.attempt}` : ''}`,
          url: `${base}/_releaseProgress?releaseId=${release.id}&environmentId=${release.environmentId}&_a=release-environment-logs` }]
      })
    }
  }
}

export async function loadPipelineRuns(client: AdoRequestClient, watch: TestPipeline, signal?: AbortSignal, range?: PipelineWindow): Promise<PipelineRun[]> {
  const byId = new Map<number, PipelineRun>()
  for await (const page of runPages(client, watch, signal, range)) {
    for (const run of page) {
      if (!range || (run.finished >= range.start && run.finished < range.end)) byId.set(run.id, run)
    }
    if (!range && byId.size >= RECENT_RUNS) break
  }
  const sorted = [...byId.values()].sort((a, b) => a.finished - b.finished || a.id - b.id)
  return range ? sorted : sorted.slice(-RECENT_RUNS)
}
