import type { AdoRequestClient } from './httpClient'
import type { PipelineRun } from './pipelineRunsApi'
import type { TestPipeline } from '../features/standup/utils/testPipelines'

export type PipelineFailure = { location: string; messages: string[] }

type BuildRecord = {
  id: string; parentId?: string; name: string; result?: string; issues?: { type: string; message: string }[]
}
type ReleaseIssue = { issueType: string; message: string }
type ReleaseTask = { name: string; status: string; issues?: ReleaseIssue[] }
type ReleasePhase = {
  name: string; status: string; errorLog?: string
  deploymentJobs?: { job?: ReleaseTask; tasks?: ReleaseTask[] }[]
}
type DeploymentAttempt = { id: number; deploymentId?: number; attempt?: number; issues?: ReleaseIssue[]; releaseDeployPhases?: ReleasePhase[] }

const failed = (status?: string) => ['failed', 'failure'].includes(status?.toLowerCase() ?? '')
const releaseErrors = (issues?: ReleaseIssue[]) => issues?.filter((issue) => issue.issueType?.toLowerCase() === 'error')
  .map((issue) => issue.message.trim()).filter(Boolean) ?? []

function buildFailures(records: BuildRecord[]): PipelineFailure[] {
  const byId = new Map(records.map((r) => [r.id, r]))
  const failures = records.filter((r) => failed(r.result) || r.issues?.some((issue) => issue.type.toLowerCase() === 'error'))
  const parents = new Set<string>()
  const details = failures.map((record) => {
    const names = [record.name]
    const visited = new Set([record.id])
    let parent = record.parentId && byId.get(record.parentId)
    while (parent && !visited.has(parent.id)) {
      parents.add(parent.id)
      visited.add(parent.id)
      names.unshift(parent.name)
      parent = parent.parentId && byId.get(parent.parentId)
    }
    const messages = record.issues?.filter((issue) => issue.type.toLowerCase() === 'error').map((issue) => issue.message.trim()).filter(Boolean) ?? []
    return { id: record.id, location: names.join(' / '), messages: [...new Set(messages)] }
  })
  // A failed task usually marks its job and stage failed too; only repeat a parent if it has an error of its own.
  return details.filter((detail) => detail.messages.length || !parents.has(detail.id))
    .map(({ location, messages }) => ({ location, messages }))
}

export async function loadPipelineFailure(
  client: AdoRequestClient, watch: TestPipeline, run: PipelineRun, signal?: AbortSignal,
): Promise<PipelineFailure[]> {
  const options = { orgName: watch.orgName, signal }
  const path = `/${encodeURIComponent(watch.projectName)}/_apis`
  const { release } = run
  if (!release) {
    const { records } = await client.request<{ records?: BuildRecord[] }>({ ...options, path: `${path}/build/builds/${run.id}/timeline` })
    return buildFailures(records ?? [])
  }
  const env = await client.request<{ name: string; deploySteps?: DeploymentAttempt[] }>({
    ...options, host: 'vsrm.dev.azure.com', path: `${path}/release/releases/${release.id}/environments/${release.environmentId}`,
    params: { '$expand': 'tasks' },
  })
  // A redeployed environment contains multiple attempts. Never describe a different attempt's error.
  const attempt = env.deploySteps?.find((step) => step.deploymentId === run.id)
    ?? env.deploySteps?.find((step) => release.attempt !== undefined && step.attempt === release.attempt)
    ?? env.deploySteps?.find((step) => !step.deploymentId && step.id === run.id)
  if (!attempt) return []
  const stage = env.name || watch.stageName
  const details: PipelineFailure[] = []
  const stageMessages = releaseErrors(attempt.issues)
  if (stageMessages.length) details.push({ location: stage, messages: stageMessages })
  for (const phase of attempt.releaseDeployPhases ?? []) {
    const location = `${stage} / ${phase.name}`
    const before = details.length
    for (const { job, tasks } of phase.deploymentJobs ?? []) {
      const jobName = job?.name ? `${location} / ${job.name}` : location
      const jobMessages = releaseErrors(job?.issues)
      const taskFailures = (tasks ?? []).flatMap((task) => {
        const messages = releaseErrors(task.issues)
        return messages.length || failed(task.status) ? [{ location: `${jobName} / ${task.name}`, messages }] : []
      })
      if (jobMessages.length || (failed(job?.status) && !taskFailures.length)) details.push({ location: jobName, messages: jobMessages })
      details.push(...taskFailures)
    }
    if (phase.errorLog?.trim() || (failed(phase.status) && before === details.length)) {
      details.push({ location, messages: phase.errorLog?.trim() ? [phase.errorLog.trim()] : [] })
    }
  }
  return details
}
