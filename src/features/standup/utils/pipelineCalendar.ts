import type { PipelineRun, PipelineWindow } from '../../../ado/pipelineRunsApi'
import { startOfLocalDay } from './dateOnly.ts'

function offsetDay(time: number, days: number) {
  const date = new Date(time)
  date.setDate(date.getDate() + days)
  // In some zones the first instant of a date is 01:00. Do not carry that hour into the following date.
  return startOfLocalDay(date.getTime())
}

export function pipelineCalendarWindow(days: number, now = Date.now()): PipelineWindow {
  if (!Number.isSafeInteger(days) || days < 1) throw new Error('Calendar history must be a positive whole number of days.')
  const start = offsetDay(now, 1 - days)
  if (!Number.isFinite(start) || new Date(start).getFullYear() < 1) throw new Error('Calendar history is too large.')
  return { start, end: offsetDay(now, 1) }
}

export function monthStart(time: number, offset = 0): number {
  const date = new Date(startOfLocalDay(time))
  date.setDate(1)
  return startOfLocalDay(date.setMonth(date.getMonth() + offset))
}

export function daysInCalendarMonth(month: number, range: PipelineWindow): number[] {
  const end = Math.min(monthStart(month, 1), range.end)
  const days: number[] = []
  for (let day = Math.max(monthStart(month), range.start); day < end; day = offsetDay(day, 1)) {
    days.push(day)
  }
  return days
}

/** Histories come from loadPipelineRuns in finish order, with the run ID breaking ties. */
export function groupPipelineDays(runs: PipelineRun[]): Map<number, PipelineRun[]> {
  const days = new Map<number, PipelineRun[]>()
  for (const run of runs) {
    const day = startOfLocalDay(run.finished)
    const group = days.get(day)
    if (group) group.push(run)
    else days.set(day, [run])
  }
  return days
}

export type TileOutcome = { failed: boolean; corner: 'mixed' | 'warning' | null }

export function describePipelineDay(runs: PipelineRun[]) {
  const last = runs.at(-1)
  if (!last) throw new Error('Cannot summarize a day without a completed pipeline run.')
  const failed = last.outcome === 'failed'
  let failures = 0, warnings = 0, failureStretches = 0, streak = 0
  runs.forEach((run, i) => {
    const isFailure = run.outcome === 'failed'
    if (isFailure) {
      failures++
      if (!i || runs[i - 1].outcome !== 'failed') failureStretches++
    } else if (run.outcome === 'warning') warnings++
    streak = isFailure === failed ? streak + 1 : 0
  })
  const mixed = failures > 0 && failures < runs.length
  const tile: TileOutcome = { failed, corner: mixed ? 'mixed' : warnings ? 'warning' : null }
  const status = failed ? (failureStretches > 1 ? 'Failing · Patchy' : 'Failing')
    : failureStretches > 1 ? 'Patchy' : failures ? 'Recovered' : warnings ? 'Passed with warnings' : 'Passed'
  const summary = `${runs.length} ${runs.length === 1 ? 'run' : 'runs'}, last ${failed ? 'failed' : 'passed'}`
    + (mixed ? `, earlier ${failed ? 'pass' : 'failure'}` : warnings ? ', warnings but no failures' : '')
  return { tile, status, summary, failures, warnings, streak }
}
