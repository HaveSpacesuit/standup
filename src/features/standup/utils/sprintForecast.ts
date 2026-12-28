import { parseDateOnly } from './dateOnly'
import type { SprintAvailability } from './sprintAvailability'
import type { StatusColumn } from './statusColumnStyles'

export type SprintEffortTotals = Record<StatusColumn, number>

/** Effort split into mutually exclusive buckets, so the three always add up to `total`. */
export type SprintForecastSnapshot = {
  /** Done. */
  complete: number
  /** Active + Review. */
  inProgress: number
  /** Blocked + New. */
  notStarted: number
  total: number
}

export type ReadySprintForecast = {
  status: 'ready'
  /** Effort committed at sprint start, including items since removed. */
  start: SprintForecastSnapshot
  /** Effort currently in the sprint. */
  current: SprintForecastSnapshot
  /** Where the current pace lands at sprint end, measured against today's scope. */
  projected: SprintForecastSnapshot
  /** Current effort of items that joined the sprint after it started. */
  addedEffort: number
  /** Sprint-start effort of items that have since left the sprint. */
  removedEffort: number
  /** Developer days off still ahead that the projection counts, which is zero when none are set. Absent when days off weren't available. */
  daysOffAhead?: number
  /** Whole working days elapsed so far, not counting today until it ends. */
  elapsedWorkingDays?: number
}

export type SprintForecast =
  | { status: 'loading' }
  | { status: 'unavailable'; reason: string }
  | ReadySprintForecast

/** Working days between two moments; with `workingShare`, each weekday counts only as much as that share of the team is working. */
export function workingDaysBetween(start: Date, finish: Date, workingShare?: (day: Date) => number): number {
  let total = 0
  for (let day = new Date(start.getFullYear(), start.getMonth(), start.getDate()); day < finish;) {
    const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)
    if (day.getDay() !== 0 && day.getDay() !== 6) {
      const overlap = Math.min(finish.getTime(), next.getTime()) - Math.max(start.getTime(), day.getTime())
      total += (workingShare ? workingShare(day) : 1) * Math.max(0, overlap) / (next.getTime() - day.getTime())
    }
    day = next
  }
  return total
}

export function calculateSprintForecast({
  startDate,
  finishDate,
  start,
  current,
  addedEffort = 0,
  removedEffort = 0,
  availability,
  now = new Date(),
}: {
  startDate?: string
  finishDate?: string
  start: SprintEffortTotals
  current: SprintEffortTotals
  addedEffort?: number
  removedEffort?: number
  /** Days off: pace is measured, and projected, per developer day instead of per calendar working day. */
  availability?: SprintAvailability
  now?: Date
}): SprintForecast {
  const firstDay = parseDateOnly(startDate)
  const lastDay = parseDateOnly(finishDate)
  if (!firstDay || !lastDay || lastDay < firstDay) {
    return { status: 'unavailable', reason: 'Sprint dates are unavailable or invalid.' }
  }

  const end = new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1)
  if (now < firstDay) {
    return { status: 'unavailable', reason: 'The sprint has not started yet.' }
  }
  const asOf = new Date(Math.min(now.getTime(), end.getTime()))
  const elapsed = workingDaysBetween(firstDay, asOf, availability?.workingShare)
  if (elapsed < 1) {
    return { status: 'unavailable', reason: 'Not enough history: at least one working day must elapse.' }
  }
  const remaining = workingDaysBetween(asOf, end, availability?.workingShare)
  const daysOffAhead = availability
    ? Math.max(0, Math.round((workingDaysBetween(asOf, end) - remaining) * availability.memberCount * 100) / 100)
    : 0
  if ([...Object.values(start), ...Object.values(current), addedEffort, removedEffort].some((value) => !Number.isFinite(value) || value < 0)) {
    return { status: 'unavailable', reason: 'Sprint effort data is invalid.' }
  }

  const snapshot = (totals: SprintEffortTotals): SprintForecastSnapshot => {
    const complete = totals.Done
    const inProgress = totals.Active + totals.Review
    const notStarted = totals.Blocked + totals.New
    return { complete, inProgress, notStarted, total: complete + inProgress + notStarted }
  }
  const initial = snapshot(start)
  const latest = snapshot(current)
  const project = (before: number, after: number) => Math.max(0, after + (after - before) * remaining / elapsed)

  // Scope churn isn't trended: completion pace is measured against today's scope, so the projected
  // buckets still add up to the same total. Not started can't exceed what's left to do.
  const complete = Math.min(latest.total, project(initial.complete, latest.complete))
  const left = latest.total - complete
  const notStarted = Math.min(left, project(initial.notStarted, latest.notStarted))

  return {
    status: 'ready',
    start: initial,
    current: latest,
    projected: { complete, inProgress: left - notStarted, notStarted, total: latest.total },
    addedEffort,
    removedEffort,
    elapsedWorkingDays: Math.floor(workingDaysBetween(firstDay, asOf) + 1e-9),
    ...(availability ? { daysOffAhead } : {}),
  }
}

/**
 * The projected share of scope that finishes if this much effort left the sprint. Only work that isn't Done can leave, so
 * completion and its pace stay as they are and only the scope they are measured against shrinks.
 */
export function projectShareWithout(forecast: ReadySprintForecast, effort: number): number {
  const leavable = forecast.current.total - forecast.current.complete
  const total = forecast.current.total - Math.min(Math.max(effort, 0), Math.max(leavable, 0))
  return total <= 0 ? 1 : Math.min(total, forecast.projected.complete) / total
}

/** Projected completion at or above this share of today's scope reads as on track. */
export const ON_TRACK_PROJECTED_SHARE = 0.9
/** Projected completion below this share reads as at risk. */
export const AT_RISK_PROJECTED_SHARE = 0.7

export type SprintForecastSummary = {
  label: string
  tone: 'positive' | 'attention' | 'neutral'
}

/** One-line forecast for the sprint ribbon, from the projected share of today's scope that will be Done. */
export function summarizeSprintForecast(forecast: SprintForecast): SprintForecastSummary {
  if (forecast.status === 'loading') {
    return { label: 'Forecast loading…', tone: 'neutral' }
  }

  if (forecast.status === 'unavailable' || forecast.projected.total <= 0) {
    return { label: 'Forecast unavailable', tone: 'neutral' }
  }

  const share = forecast.projected.complete / forecast.projected.total
  const percent = `${Math.round(share * 100)}% projected`
  if (share >= ON_TRACK_PROJECTED_SHARE) {
    return { label: `On track · ${percent}`, tone: 'positive' }
  }

  if (share < AT_RISK_PROJECTED_SHARE) {
    return { label: `At risk · ${percent}`, tone: 'attention' }
  }

  return { label: percent, tone: 'neutral' }
}
