import type { SprintDaysOff, TeamMember, WorkItemSummary } from '../../../ado/types'
import { resolveStatusFromStateAndTags, shouldHideByTagRules, type TagRule } from '../../../ado/workItemStatus'
import { parseDateOnly } from './dateOnly'
import { createSprintAvailability } from './sprintAvailability'
import { createEmptyEffortTotals } from './sprintEffortTotals'
import { calculateSprintForecast, workingDaysBetween } from './sprintForecast'
import { getProjectedPercent } from './sprintForecastView'
import { getSprintWeekdays, resolveItemDeveloper, type BaselineSprint, type MemberLookup } from './sprintPlanning'
import type { ForecastFields, RetrospectiveItem, SprintRetrospective } from './sprintRetrospective'

type Stage = 'notStarted' | 'development' | 'review' | 'testing'
type OpenWork = { stage: Stage; effort: number; developer?: TeamMember; carried?: boolean }
type Sample = { work: OpenWork[]; raw: number; open: number }
type Check = { name: string; path: string; raw: number; adjusted: number | null; actual: number }

export type CarryOver =
  | { status: 'unavailable'; reason: string }
  | {
    status: 'ready'
    from: string
    tentative: boolean
    projectedPercent: number
    raw: number
    reserve: number
    byDeveloper: ReadonlyMap<TeamMember | undefined, number>
    unestimated: number
    checks: Check[]
    calibrated: boolean
  }

type Args = {
  source: SprintRetrospective
  current: readonly WorkItemSummary[]
  daysOff: SprintDaysOff | null
  baseline: readonly BaselineSprint[]
  members: readonly TeamMember[]
  memberFor: MemberLookup
  isTester: (member: TeamMember) => boolean
  testingStates: readonly string[]
  tagRules: TagRule[]
  now: Date
}

const sum = <T>(items: readonly T[], value: (item: T) => number) => items.reduce((total, item) => total + value(item), 0)
const normalize = (state: string) => state.trim().replace(/\s+/g, ' ').toLowerCase()

/** Correct the forecast's open-work share by the observed error for each stage, weighted by points at the checkpoint. */
function correction(samples: readonly Sample[]) {
  const offsets = new Map<Stage, { error: number; effort: number }>()
  for (const { work, raw, open } of samples) {
    for (const item of work) {
      const offset = offsets.get(item.stage) ?? { error: 0, effort: 0 }
      offset.error += item.effort * ((item.carried ? 1 : 0) - raw / open)
      offset.effort += item.effort
      offsets.set(item.stage, offset)
    }
  }
  return (sample: Sample, item: OpenWork) => {
    const offset = offsets.get(item.stage)
    const share = sample.raw / sample.open + (offset ? offset.error / offset.effort : 0)
    return item.effort * Math.max(0, Math.min(1, share))
  }
}

/** Match the fraction of weekdays elapsed, including the time of day, even across sprints of different lengths. */
function checkpoint(retrospective: SprintRetrospective, progress: number): Date {
  const days = getSprintWeekdays(retrospective.sprint)
  const elapsed = days.length * progress
  const day = days[Math.floor(elapsed)]
  if (!day) return new Date(retrospective.closeAt - 1)
  const time = parseDateOnly(day)!
  time.setMilliseconds(Math.round((elapsed % 1) * 86_400_000))
  return time
}

/** Predict only work still in the current sprint. Only an older sprint's outcome may train a historical prediction. */
export function projectCarryOver({ source, current, daysOff, baseline, members, memberFor, isTester, testingStates, tagRules, now }: Args): CarryOver {
  const testing = new Set(testingStates.map(normalize))
  const history = new Map(source.items.map((item) => [item.id, item]))
  function snapshot({ retrospective, daysOff }: BaselineSprint, at: Date, live?: readonly WorkItemSummary[]) {
    const start = createEmptyEffortTotals()
    const totals = createEmptyEffortTotals()
    const work: OpenWork[] = []
    let unestimated = 0
    const add = (fields: ForecastFields, item?: RetrospectiveItem, card?: WorkItemSummary) => {
      if (shouldHideByTagRules(fields.tags, tagRules)) return
      const status = resolveStatusFromStateAndTags(fields.state, fields.tags, tagRules)
      const effort = fields.effort ?? 0
      totals[status] += effort
      if (status === 'Done') return
      if (fields.effort === undefined) unestimated++
      if (effort <= 0) return
      const stage = testing.has(normalize(fields.state)) ? 'testing'
        : status === 'Review' ? 'review' : status === 'Active' ? 'development' : 'notStarted'
      const owner = memberFor(card?.assignedTo)
      const developer = card && item && (stage === 'testing' || (owner && isTester(owner)))
        ? resolveItemDeveloper(item, memberFor, isTester).member : owner
      work.push({ stage, effort, developer, carried: item?.openAtNextKickoff })
    }
    for (const item of retrospective.items) {
      const initial = item.planned && item.forecastHistory[0]?.value
      if (initial && !shouldHideByTagRules(initial.tags, tagRules)) {
        start[resolveStatusFromStateAndTags(initial.state, initial.tags, tagRules)] += initial.effort ?? 0
      }
      if (live) continue
      const fields = item.forecastHistory.findLast((entry) => entry.at <= at.getTime())?.value
      if (fields) add(fields, item)
    }
    for (const card of live ?? []) {
      if (card.kind === 'pull-request' || card.iterationPath?.toLowerCase() !== source.sprint.path.toLowerCase()) continue
      add({ state: card.state ?? card.status, effort: card.effort, tags: card.tags?.join(';') ?? '' }, history.get(card.id), card)
    }
    const forecast = calculateSprintForecast({
      ...retrospective.sprint, start, current: totals, now: at,
      availability: daysOff ? createSprintAvailability(daysOff, members) : undefined,
    })
    if (forecast.status !== 'ready') return forecast
    if (!forecast.current.total) return { status: 'unavailable' as const, reason: 'There is no estimated effort in the current sprint.' }
    const open = sum(work, (item) => item.effort)
    // A reopened item can make the trend project less Done than is already complete.
    const raw = Math.min(open, forecast.projected.total - forecast.projected.complete)
    return { status: 'ready' as const, work, raw, open, unestimated, projectedPercent: getProjectedPercent(forecast) }
  }

  const live = snapshot({ retrospective: source, daysOff }, now, current)
  if (live.status !== 'ready') return { status: 'unavailable', reason: live.status === 'unavailable' ? live.reason : 'Forecast is loading.' }
  const progress = workingDaysBetween(new Date(source.kickoffAt), now) / getSprintWeekdays(source.sprint).length
  const samples: Sample[] = []
  const checks: Check[] = []
  for (const entry of [...baseline].sort((a, b) => a.retrospective.kickoffAt - b.retrospective.kickoffAt)) {
    const { retrospective } = entry
    if (retrospective.unreadItemIds.length || retrospective.items.some((item) => item.openAtNextKickoff === undefined)) continue
    const sample = snapshot(entry, checkpoint(retrospective, progress))
    if (sample.status !== 'ready' || !sample.open) continue
    const predict = correction(samples)
    checks.push({
      name: retrospective.sprint.name,
      path: retrospective.sprint.path,
      raw: sample.raw,
      adjusted: samples.length ? sum(sample.work, (item) => predict(sample, item)) : null,
      actual: sum(sample.work, (item) => item.carried ? item.effort : 0),
    })
    samples.push(sample)
  }
  const trials = checks.flatMap(({ adjusted, raw, actual }) => adjusted === null ? [] : [Math.abs(raw - actual) - Math.abs(adjusted - actual)])
  const calibrated = trials.length >= 2 && trials.reduce((total, improvement) => total + improvement, 0) > 0
  const predict = correction(calibrated ? samples : [])
  const byDeveloper = new Map<TeamMember | undefined, number>()
  let reserve = 0
  for (const item of live.work) {
    const amount = predict(live, item)
    if (amount) byDeveloper.set(item.developer, (byDeveloper.get(item.developer) ?? 0) + amount)
    reserve += amount
  }
  return {
    status: 'ready', from: source.sprint.name, tentative: progress < 0.5, projectedPercent: live.projectedPercent,
    unestimated: live.unestimated, raw: live.raw, reserve: Math.round((calibrated ? reserve : live.raw) * 10) / 10, byDeveloper, checks, calibrated,
  }
}
