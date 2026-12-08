import type { AdoRequestClient } from './httpClient'
import { historyPages } from './historyPages'
import type { TestPipeline } from '../features/standup/utils/testPipelines'

export type RunOutcome = 'passed' | 'warning' | 'failed'
type PostApproval = 'pending' | 'rejected'
export type PipelineRun = {
  id: number
  finished: number
  outcome: RunOutcome
  url: string
  name: string
  release?: { id: number; environmentId: number; attempt?: number; postApproval?: PostApproval }
}
export type RunHistory = { watch: TestPipeline; runs: PipelineRun[]; error: string | null }
/** Inclusive local-day start and exclusive end, expressed as instants for ADO. */
export type PipelineWindow = { start: number; end: number }
export const RECENT_RUNS = 10
export const OUTCOME_LABELS: Record<RunOutcome, string> = {
  passed: 'Passed', warning: 'Passed with warnings', failed: 'Failed',
}
export const POST_APPROVAL_LABELS: Record<PostApproval, string> = {
  pending: 'Pending approval after deployment', rejected: 'Post-deployment approval rejected',
}

export function pipelineRunStatusLabel(run: PipelineRun): string {
  const approval = run.release?.postApproval
  return approval ? `${OUTCOME_LABELS[run.outcome]} · ${POST_APPROVAL_LABELS[approval]}` : OUTCOME_LABELS[run.outcome]
}

type Approval = { attempt?: number; approvalType?: string; status: string; createdOn?: string }
type Deployment = {
  id: number; release: { id: number; name?: string }; releaseEnvironment: { id: number }; attempt?: number
  deploymentStatus: string; operationStatus?: string; startedOn?: string; lastModifiedOn: string
  preDeployApprovals?: Approval[]; postDeployApprovals?: Approval[]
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

const isRecordedDate = (date?: string): date is string => Boolean(date && !date.startsWith('0001-01-01'))

function deploymentResult(deployment: Deployment): { outcome: RunOutcome; finished: number; postApproval?: PostApproval } | null {
  const status = deployment.deploymentStatus?.toLowerCase(), op = deployment.operationStatus?.toLowerCase()
  if (['canceled', 'cancelled'].includes(status) || op === 'canceled' || op === 'phasecanceled' || op === 'cancelling') return null
  if (op === 'phasefailed' || op === 'gatefailed') return { outcome: 'failed', finished: finishTime(deployment.lastModifiedOn) }

  const reported = status === 'undefined' ? null : outcome(status)
  const forAttempt = (a: Approval) => a.attempt === undefined || deployment.attempt === undefined || a.attempt === deployment.attempt
  const post = (deployment.postDeployApprovals ?? []).filter((a) => forAttempt(a) && (!a.approvalType || a.approvalType.toLowerCase() === 'postdeploy'))
  const preBlocked = deployment.preDeployApprovals?.some((a) => forAttempt(a) && ['pending', 'rejected'].includes(a.status.toLowerCase()))
  // "Pending" and "Rejected" describe both entry and exit approvals. Only an actual exit approval proves deployment.
  const atApproval = !op || ['undefined', 'pending', 'approved', 'rejected', 'phasesucceeded', 'phasepartiallysucceeded'].includes(op)
  if (atApproval && !preBlocked && post.length) {
    const states = new Set(post.map((a) => a.status.toLowerCase()))
    const postApproval = states.has('rejected') ? 'rejected' : states.has('pending') ? 'pending' : undefined
    const healthy = op !== 'rejected' && reported !== 'failed'
    const approvedDeployment = states.has('approved') && (reported === 'passed' || reported === 'warning')
    if (postApproval === 'rejected' || (healthy && (postApproval === 'pending' || approvedDeployment))) {
      // Approval edits can be weeks later. Date the deployment by its first exit-approval request.
      const requested = post.filter((a) => ['pending', 'approved', 'rejected', 'reassigned'].includes(a.status.toLowerCase()))
        .map((a) => a.createdOn).filter(isRecordedDate).map(finishTime)
      const fallback = isRecordedDate(deployment.startedOn) ? deployment.startedOn : deployment.lastModifiedOn
      return { outcome: reported === 'warning' || op === 'phasepartiallysucceeded' ? 'warning' : 'passed',
        finished: requested.length ? Math.min(...requested) : finishTime(fallback), postApproval }
    }
  }
  const result = op === 'rejected' ? 'failed' : reported
  if (result !== 'failed' && (op === 'pending' || op === 'manualinterventionpending' || preBlocked)) return null
  return result ? { outcome: result, finished: finishTime(deployment.lastModifiedOn) } : null
}

const byFinish = (a: PipelineRun, b: PipelineRun) => a.finished - b.finished || a.id - b.id

export async function loadPipelineRuns(client: AdoRequestClient, watch: TestPipeline, signal?: AbortSignal, range?: PipelineWindow): Promise<PipelineRun[]> {
  const project = encodeURIComponent(watch.projectName)
  const base = projectUrl(watch)
  const top = range ? 100 : RECENT_RUNS
  const min = range && new Date(range.start).toISOString()
  const max = range && new Date(range.end).toISOString()
  const byId = new Map<number, PipelineRun>()
  const add = (run: PipelineRun) => {
    if (!range || (run.finished >= range.start && run.finished < range.end)) byId.set(run.id, run)
  }
  if (watch.kind === 'build') {
    for await (const { items } of historyPages<Build>(client, {
      orgName: watch.orgName, path: `/${project}/_apis/build/builds`, signal,
      params: { definitions: watch.definitionId, statusFilter: 'completed', queryOrder: 'finishTimeDescending', '$top': top, minTime: min, maxTime: max },
    }, 'build')) {
      for (const build of items) {
        if (build.status !== 'completed') continue
        const result = outcome(build.result)
        if (result) add({ id: build.id, finished: finishTime(build.finishTime), outcome: result,
          name: build.buildNumber || `Build ${build.id}`, url: `${base}/_build/results?buildId=${build.id}` })
      }
      if (!range && byId.size >= RECENT_RUNS) break
    }
  } else {
    if (!watch.stageDefinitionId) throw new Error('Select a deployment stage for this release watch.')
    const pages = (minModifiedTime: string | undefined, pageSize: number) => historyPages<Deployment>(client, {
      orgName: watch.orgName, host: 'vsrm.dev.azure.com', path: `/${project}/_apis/release/deployments`,
      params: { definitionId: watch.definitionId, definitionEnvironmentId: watch.stageDefinitionId,
        latestAttemptsOnly: false, queryOrder: 'descending', '$top': pageSize, minModifiedTime, maxStartedTime: max },
      signal,
    }, 'deployment')
    let hasEarlierApprovalDate = false
    const collect = (deployments: Deployment[]) => {
      for (const deployment of deployments) {
        const result = deploymentResult(deployment)
        if (!result) continue
        if (!range && result.finished < Date.parse(deployment.lastModifiedOn)) hasEarlierApprovalDate = true
        const release = { id: deployment.release.id, environmentId: deployment.releaseEnvironment.id, attempt: deployment.attempt, postApproval: result.postApproval }
        add({ id: deployment.id, finished: result.finished, outcome: result.outcome, release,
          name: `${deployment.release.name || `Release ${release.id}`}${deployment.attempt ? ` · Attempt ${deployment.attempt}` : ''}`,
          url: `${base}/_releaseProgress?releaseId=${release.id}&environmentId=${release.environmentId}&_a=release-environment-logs` })
      }
    }
    for await (const { items, hasMore } of pages(min, top)) {
      collect(items)
      if (!range && byId.size >= RECENT_RUNS) {
        if (!hasMore || !hasEarlierApprovalDate) break
        // A recently rejected old deployment may precede newer QA results on later pages. Every contender
        // was last modified at or after its deployment, so bound the remaining search by the tenth result.
        const sorted = [...byId.values()].sort(byFinish)
        const cutoff = new Date(sorted[sorted.length - RECENT_RUNS].finished).toISOString()
        for await (const page of pages(cutoff, 100)) collect(page.items)
        break
      }
    }
  }
  const sorted = [...byId.values()].sort(byFinish)
  return range ? sorted : sorted.slice(-RECENT_RUNS)
}
