import type { TeamMember, WorkItemSummary } from '../../../ado/types'
import { resolveMatchingTagRules, resolveStatusFromStateAndTags, type TagRule, type WorkItemStatus } from '../../../ado/workItemStatus'
import type { ProjectWorkItemTypeInfo } from '../../../ado/workItemTypesApi'
import { attentionStateCategory } from './attentionTags'
import {
  PLANNING_HISTORY_LIMIT,
  createForecastStageLookup,
  forecastDevelopers,
  getCreditedEffort,
  measureCommitment,
  measureDeveloperHistory,
  type BaselineSprint,
  type ForecastStage,
  type SprintCommitment,
} from './sprintPlanning'
import type { RetrospectiveItem } from './sprintRetrospective'

export const HEAD_START_HISTORY_LIMIT = 15
export const MIN_HEAD_START_SAMPLES = 2

const underway = ['development', 'review', 'testing'] as const
type Stage = typeof underway[number]
type StageReason = 'history' | 'no-gain' | 'not-better' | null
type Kickoff = Record<ForecastStage, SprintCommitment>
type Check = { forecast: number; adjusted: number; actual: number }
type Trial = Check & { aboveUsual: Stage[] }

export type HeadStart = {
  /** All estimated items already underway, including those that still count in full. */
  byItem: ReadonlyMap<number, number>
  effort: number
  sprintCount: number
  freshKickoffs: number
  freshShare: number | null
  stages: {
    stage: Stage
    effort: number
    kickoffs: number
    comparisons: number
    share: number | null
    advantage: number | null
    reason: StageReason
  }[]
  advantage: number
  usual: number
  credit: number
  checks: Check[]
  reason: StageReason | 'availability' | 'loading' | 'usual'
}

export type HeadStartEstimator = (scheduled: readonly WorkItemSummary[], capacity: number | null) => HeadStart | null

export function meanDeliveryError(checks: readonly Check[], prediction: 'forecast' | 'adjusted'): number | null {
  if (!checks.length) return null
  return checks.reduce((sum, check) => sum + Math.abs(check[prediction] - check.actual), 0) / checks.length
}

function replayReason(checks: readonly Check[]) {
  const before = meanDeliveryError(checks, 'forecast')
  const after = meanDeliveryError(checks, 'adjusted')
  if (checks.length < MIN_HEAD_START_SAMPLES || before === null || after === null) return 'history'
  return after >= before ? 'not-better' : null
}

type Args = {
  baseline: readonly BaselineSprint[]
  historyPending?: boolean
  developers: readonly TeamMember[]
  developerOf: (item: RetrospectiveItem) => TeamMember | undefined
  statesByType: ProjectWorkItemTypeInfo['statesByType']
  testingStates: readonly string[]
  tagRules: TagRule[]
}

/** Compare shares of kickoff points delivered, not a guess at the percent complete of any individual item. */
function learn(samples: readonly Kickoff[], delivered: number, trials?: readonly Trial[]) {
  const measure = (stage: ForecastStage) => {
    const observed = samples.map((sample) => sample[stage]).filter(({ committed }) => committed > 0)
    const effort = observed.reduce((sum, sample) => sum + sample.committed, 0)
    const share = observed.length < MIN_HEAD_START_SAMPLES ? null : observed.reduce((sum, sample) => sum + sample.completed, 0) / effort
    return { effort, share, kickoffs: observed.length }
  }
  const { share: freshShare, kickoffs: freshKickoffs } = measure('notStarted')
  const stages = underway.map((stage) => {
    const { effort, share, kickoffs } = measure(stage)
    const comparable = share !== null && freshShare !== null
    const gain = comparable ? Math.max(0, share - freshShare) : 0
    // Normal delivery already includes the benefit of a typical mix of early starts.
    const usual = delivered > 0 ? effort * gain / delivered : 0
    // A successful review forecast isn't evidence for work still in development.
    const checks = trials?.filter(({ aboveUsual }) => aboveUsual.includes(stage))
    let reason: StageReason = null
    if (!comparable) reason = 'history'
    else if (!gain) reason = 'no-gain'
    else if (checks) reason = replayReason(checks)
    return { stage, share, kickoffs, comparisons: checks?.length ?? 0, usual, gain: reason ? 0 : gain, reason }
  })
  const usualShare = stages.reduce((sum, row) => sum + row.usual, 0)
  const project = (effort: Record<Stage, number>, capacity: number) => {
    const advantage = stages.reduce((sum, row) => sum + effort[row.stage] * row.gain, 0)
    const usual = capacity * usualShare
    const extra = Math.min(advantage, Math.max(0, Math.round((advantage - usual) * 10) / 10))
    const aboveUsual = stages.filter((row) => effort[row.stage] * row.gain > capacity * row.usual).map((row) => row.stage)
    return { advantage, usual, extra, aboveUsual }
  }
  return { freshShare, freshKickoffs, stages, project }
}

/** Replay each kickoff using only older results, then reuse the learned rates across scheduled edits and refreshes. */
export function createHeadStartEstimator({ baseline, historyPending, developers, developerOf, statesByType, testingStates, tagRules }: Args): HeadStartEstimator {
  const stageFor = createForecastStageLookup(testingStates)
  const classify = (workItemType: string | undefined, state: string, tags: string | string[], fallback?: WorkItemStatus): ForecastStage | null => {
    const category = attentionStateCategory({ workItemType, state }, statesByType)
    if (category === 'completed' || category === 'removed') return null
    const rules = resolveMatchingTagRules(tags, tagRules)
    if (rules.some(({ action }) => action === 'unlisted')) return null
    const status = !state && fallback && !rules.length ? fallback : resolveStatusFromStateAndTags(state, tags, rules)
    if (status === 'Blocked' || status === 'Done') return null
    const stage = stageFor(state, status)
    if (stage !== 'notStarted' || rules.length) return stage
    // A custom in-progress state may have no board mapping.
    return category === 'resolved' ? 'review' : category === 'inprogress' ? 'development' : stage
  }

  const prior: BaselineSprint[] = []
  const samples: Kickoff[] = []
  const trials: Trial[] = []
  let delivered = 0
  for (const entry of [...baseline].sort((a, b) => a.retrospective.kickoffAt - b.retrospective.kickoffAt)) {
    const { retrospective, daysOff } = entry
    if (!daysOff || retrospective.unreadItemIds.length) continue
    const groups: Record<ForecastStage, RetrospectiveItem[]> = { notStarted: [], development: [], review: [], testing: [] }
    for (const item of retrospective.items) {
      const first = item.forecastHistory[0]
      if (!item.planned || first?.at !== retrospective.kickoffAt || !first.value || (item.plannedEffort ?? 0) <= 0) continue
      const stage = classify(item.workItemType, first.value.state, first.value.tags)
      if (stage) groups[stage].push(item)
    }
    const kickoff = {
      notStarted: measureCommitment(groups.notStarted),
      development: measureCommitment(groups.development),
      review: measureCommitment(groups.review),
      testing: measureCommitment(groups.testing),
    }
    // Replay the same five-sprint pace as the live plan, even as stage evidence accumulates over more sprints.
    const histories = measureDeveloperHistory(prior.slice(-PLANNING_HISTORY_LIMIT), developers, developerOf)
    const rows = forecastDevelopers(developers, histories, retrospective.sprint, daysOff).filter((row) => row.forecast !== null)
    const forecast = rows.reduce((sum, row) => sum + (row.forecast ?? 0), 0)
    const { extra, aboveUsual } = learn(samples, delivered).project({
      development: kickoff.development.committed, review: kickoff.review.committed, testing: kickoff.testing.committed,
    }, forecast)
    const known = new Set(rows.map((row) => row.member))
    let actual = 0
    for (const item of retrospective.items) {
      const member = developerOf(item)
      if (!member) continue
      const points = getCreditedEffort(item)
      delivered += points
      if (known.has(member)) actual += points
    }
    if (forecast > 0 && extra > 0) trials.push({ forecast, adjusted: forecast + extra, actual, aboveUsual })
    samples.push(kickoff)
    prior.push(entry)
  }

  const model = learn(samples, delivered, trials)
  const gains = new Map(model.stages.map(({ stage, gain }) => [stage, gain]))
  return (scheduled, capacity) => {
    const points = { development: 0, review: 0, testing: 0 }
    const byItem = new Map<number, number>()
    for (const item of scheduled) {
      if (item.kind === 'pull-request' || item.effort === undefined || item.effort <= 0) continue
      const stage = classify(item.workItemType, item.state ?? '', item.tags ?? [], item.status)
      if (!stage || stage === 'notStarted') continue
      points[stage] += item.effort
      byItem.set(item.id, item.effort * (gains.get(stage) ?? 0))
    }
    if (!byItem.size) return null
    const present = model.stages.filter(({ stage }) => points[stage] > 0)
    const stages = present.map(({ stage, share, kickoffs, comparisons, gain, reason }) => ({
      stage, share, kickoffs, comparisons, reason, effort: points[stage], advantage: reason && reason !== 'no-gain' ? null : points[stage] * gain,
    }))
    const { advantage, usual, extra, aboveUsual } = model.project(points, capacity ?? 0)
    const checks = trials.filter((trial) => trial.aboveUsual.some((stage) => advantage ? aboveUsual.includes(stage) : points[stage] > 0))
    let reason: HeadStart['reason'] = null
    if (!capacity) reason = 'availability'
    else if (historyPending) reason = 'loading'
    else if (!advantage && present.some((row) => row.reason === 'history')) reason = 'history'
    else if (!advantage) reason = present.some((row) => row.reason === 'not-better') ? 'not-better' : 'no-gain'
    else if (!extra) reason = 'usual'
    else reason = replayReason(checks)
    const credit = reason ? 0 : extra
    for (const [id, value] of byItem) byItem.set(id, credit ? value / advantage * credit : 0)
    const effort = stages.reduce((sum, row) => sum + row.effort, 0)
    return { byItem, effort, sprintCount: samples.length, freshKickoffs: model.freshKickoffs, freshShare: model.freshShare, stages, advantage, usual, credit, checks, reason }
  }
}
