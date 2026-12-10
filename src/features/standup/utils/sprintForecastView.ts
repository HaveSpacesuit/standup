import { AT_RISK_PROJECTED_SHARE, ON_TRACK_PROJECTED_SHARE, type ReadySprintForecast, type SprintForecastSnapshot } from './sprintForecast'

/** Left-to-right order of a bar's segments and the legend; done work comes first. */
export const FORECAST_SEGMENTS = [
  { key: 'complete', label: 'Done' },
  { key: 'inProgress', label: 'In progress' },
  { key: 'notStarted', label: 'Not started' },
] as const

export type ForecastSegmentKey = (typeof FORECAST_SEGMENTS)[number]['key']

export type ForecastBarView = {
  key: 'start' | 'current' | 'projected'
  label: string
  /** Effort shown at the end of the bar. */
  total: number
  /** Segments with effort, each with its width as a fraction (0-1) of the widest bar, so bars compare at one scale. */
  segments: { key: ForecastSegmentKey; effort: number; width: number }[]
  description: string
}

const formatEffort = (value: number) => new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value)
const formatPoints = (value: number) => `${formatEffort(value)} ${value === 1 ? 'pt' : 'pts'}`
const formatDays = (value: number, unit: string) => `${formatEffort(value)} ${unit} ${value === 1 ? 'day' : 'days'}`

function describeSegments(snapshot: SprintForecastSnapshot): string {
  return FORECAST_SEGMENTS.map(({ key, label }) => `${formatEffort(snapshot[key])} ${label.toLowerCase()}`).join(', ')
}

/** Start, now and projected bars. The projected bar shows only the Done estimate, so a forecast never reads as a measurement of the rest. */
export function describeForecastBars(forecast: ReadySprintForecast): ForecastBarView[] {
  const scale = Math.max(forecast.start.total, forecast.current.total)
  const width = (effort: number) => (scale > 0 ? Math.max(0, effort) / scale : 0)
  const segmentsOf = (snapshot: SprintForecastSnapshot, keys: readonly ForecastSegmentKey[]) =>
    FORECAST_SEGMENTS.filter(({ key }) => keys.includes(key) && snapshot[key] > 0)
      .map(({ key }) => ({ key, effort: snapshot[key], width: width(snapshot[key]) }))
  const allKeys = FORECAST_SEGMENTS.map(({ key }) => key)
  const projectedDone = Math.round(forecast.projected.complete)

  return [
    {
      key: 'start',
      label: 'Start',
      total: forecast.start.total,
      segments: segmentsOf(forecast.start, allKeys),
      description: `Start: ${formatPoints(forecast.start.total)} committed. ${describeSegments(forecast.start)}.`,
    },
    {
      key: 'current',
      label: 'Now',
      total: forecast.current.total,
      segments: segmentsOf(forecast.current, allKeys),
      description: `Now: ${formatPoints(forecast.current.total)} in scope. ${describeSegments(forecast.current)}.`,
    },
    {
      key: 'projected',
      label: 'Projected',
      total: projectedDone,
      segments: segmentsOf({ ...forecast.projected, complete: projectedDone }, ['complete']),
      description: `Projected: ${formatPoints(projectedDone)} of ${formatPoints(forecast.projected.total)} done by sprint end.`,
    },
  ]
}

/** Whole percent of today's scope projected to be Done, matching the forecast chip. */
export function getProjectedPercent(forecast: ReadySprintForecast): number {
  return forecast.projected.total > 0 ? Math.round(forecast.projected.complete / forecast.projected.total * 100) : 0
}

export function describeForecastStatus(forecast: ReadySprintForecast): 'On track' | 'At risk' | 'Slightly behind' {
  const share = forecast.projected.total > 0 ? forecast.projected.complete / forecast.projected.total : 0
  if (share >= ON_TRACK_PROJECTED_SHARE) return 'On track'
  if (share < AT_RISK_PROJECTED_SHARE) return 'At risk'
  return 'Slightly behind'
}

/** The forecast's note about days off, or null when there is nothing to say because none are set. */
export function describeDaysOff(daysOffAhead: number | undefined): string | null {
  if (daysOffAhead === undefined) {
    return 'Days off couldn’t be read from the sprint, so every working day counts in full.'
  }
  if (daysOffAhead <= 0) {
    return null
  }

  return `${formatDays(daysOffAhead, 'developer')} off ahead ${daysOffAhead === 1 ? 'is' : 'are'} counted in the projection.`
}

/** One sentence on where the scope came from, the pace so far and days off. */
export function describeForecastScope(forecast: ReadySprintForecast): string {
  const parts = [
    `${formatPoints(forecast.current.total)} in scope = ${formatEffort(forecast.start.total)} committed + ${formatEffort(forecast.addedEffort)} added − ${formatEffort(forecast.removedEffort)} moved out.`,
  ]
  if (forecast.elapsedWorkingDays !== undefined && forecast.elapsedWorkingDays >= 1) {
    const done = Math.max(0, forecast.current.complete - forecast.start.complete)
    parts.push(`Pace so far: ${formatPoints(done)} done in ${formatDays(forecast.elapsedWorkingDays, 'working')}.`)
  }
  const daysOff = describeDaysOff(forecast.daysOffAhead)
  if (daysOff) parts.push(daysOff)
  return parts.join(' ')
}