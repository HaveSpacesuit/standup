import type { SprintDaysOff, SprintDaysOffChange, TeamIterationOption, TeamMember } from '../../../ado/types'
import { formatDateKey, parseDateOnly } from './dateOnly'

export type CalendarRange = {
  startDate: string
  finishDate: string
}

export type CalendarSprintSegment = CalendarRange & {
  iteration: TeamIterationOption
  workingDays: number
}

export type SprintWorkingDays = {
  total: number
  remaining: number
}

/** Prefer the Azure DevOps ID. A sign-in can bridge rosters with different IDs, but a display name cannot. */
export function findCalendarMember(members: readonly TeamMember[], identity: Pick<TeamMember, 'id' | 'uniqueName'>) {
  const id = identity.id?.trim().toLowerCase()
  if (id) {
    const matches = members.filter((member) => member.id?.toLowerCase() === id)
    if (matches.length) return matches.length === 1 ? matches[0] : undefined
  }
  const signIn = identity.uniqueName?.trim().toLowerCase()
  if (!signIn) return undefined
  const matches = members.filter((member) => member.uniqueName?.trim().toLowerCase() === signIn)
  return matches.length === 1 ? matches[0] : undefined
}

export function addCalendarDays(date: Date, amount: number): Date {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  next.setDate(next.getDate() + amount)
  return next
}

export function startOfCalendarWeek(date: Date): Date {
  return addCalendarDays(date, -date.getDay())
}

export function getCalendarDays(start: Date, count: number): Date[] {
  return Array.from({ length: count }, (_value, index) => addCalendarDays(start, index))
}

function validDateRange(iteration: TeamIterationOption): { start: string; finish: string } | null {
  const start = iteration.startDate?.slice(0, 10)
  const finish = iteration.finishDate?.slice(0, 10)
  const parsedStart = parseDateOnly(start)
  const parsedFinish = parseDateOnly(finish)
  if (!iteration.id || !start || !finish
    || !parsedStart || formatDateKey(parsedStart) !== start
    || !parsedFinish || formatDateKey(parsedFinish) !== finish
    || finish < start) {
    return null
  }
  return { start, finish }
}

export function getIterationsForRange(
  iterations: readonly TeamIterationOption[],
  start: Date,
  finish: Date,
): TeamIterationOption[] {
  const first = formatDateKey(start)
  const last = formatDateKey(finish)
  return iterations
    .filter((iteration) => {
      const range = validDateRange(iteration)
      return range && range.start <= last && range.finish >= first
    })
    .sort((left, right) => left.startDate!.localeCompare(right.startDate!))
}

export function getSprintWorkingDays(
  iteration: TeamIterationOption,
  daysOff: SprintDaysOff,
  today = new Date(),
): SprintWorkingDays | null {
  const range = validDateRange(iteration)
  if (!range) return null
  const start = parseDateOnly(range.start)!
  const finish = parseDateOnly(range.finish)!
  const firstRemaining = formatDateKey(today) > range.start ? formatDateKey(today) : range.start
  const teamDays = new Set(daysOff.teamDays)
  let total = 0
  let remaining = 0

  for (let day = start; day <= finish; day = addCalendarDays(day, 1)) {
    if (day.getDay() === 0 || day.getDay() === 6 || teamDays.has(formatDateKey(day))) continue
    total++
    if (formatDateKey(day) >= firstRemaining) remaining++
  }

  return { total, remaining }
}

export function getCalendarSprintSegments(
  iterations: readonly TeamIterationOption[],
  weekStart: Date,
): Array<CalendarSprintSegment> {
  const weekFinish = addCalendarDays(weekStart, 6)
  const first = formatDateKey(weekStart)
  const last = formatDateKey(weekFinish)
  return iterations.flatMap((iteration) => {
    const range = validDateRange(iteration)
    if (!range || range.start > last || range.finish < first) return []
    const startDate = range.start > first ? range.start : first
    const finishDate = range.finish < last ? range.finish : last
    const start = parseDateOnly(startDate)!
    const workingDays = getCalendarDays(start, 7).filter((day) => {
      const key = formatDateKey(day)
      return key >= startDate && key <= finishDate && day.getDay() !== 0 && day.getDay() !== 6
    }).length
    return [{ iteration, startDate, finishDate, workingDays }]
  }).sort((left, right) => left.startDate.localeCompare(right.startDate))
}

export function splitCalendarRangeBySprint(
  startDate: string,
  finishDate: string,
  iterations: readonly TeamIterationOption[],
): { segments: CalendarSprintSegment[]; error: string | null } {
  const start = parseDateOnly(startDate)
  const finish = parseDateOnly(finishDate)
  if (!start || formatDateKey(start) !== startDate || !finish || formatDateKey(finish) !== finishDate) {
    return { segments: [], error: 'Enter valid start and end dates.' }
  }
  if (finish < start) return { segments: [], error: 'The end date must be on or after the start date.' }

  const coverage = new Map<string, TeamIterationOption[]>()
  for (let day = start; day <= finish; day = addCalendarDays(day, 1)) {
    if (day.getDay() === 0 || day.getDay() === 6) continue
    const key = formatDateKey(day)
    const matching = iterations.filter((iteration) => {
      const range = validDateRange(iteration)
      return range && key >= range.start && key <= range.finish
    })
    if (matching.length !== 1) {
      return {
        segments: [],
        error: matching.length === 0
          ? `No sprint covers ${key}. No dates were changed.`
          : `More than one sprint covers ${key}. No dates were changed.`,
      }
    }
    coverage.set(key, matching)
  }

  if (coverage.size === 0) return { segments: [], error: 'Choose a range that includes at least one weekday.' }

  const segments = new Map<string, CalendarSprintSegment>()
  for (const [key, [iteration]] of coverage) {
    const existing = segments.get(iteration.path)
    if (existing) {
      existing.startDate = key < existing.startDate ? key : existing.startDate
      existing.finishDate = key > existing.finishDate ? key : existing.finishDate
      existing.workingDays++
    } else {
      segments.set(iteration.path, { iteration, startDate: key, finishDate: key, workingDays: 1 })
    }
  }

  return { segments: [...segments.values()], error: null }
}

/** A missing or ambiguous capacity entry is different from a schedule with no days off. */
export function getSprintDaysOffChangeCount(
  segment: CalendarSprintSegment,
  daysOff: SprintDaysOff,
  target: SprintDaysOffChange['target'],
  action: SprintDaysOffChange['action'],
): number | null {
  let days = daysOff.teamDays
  if (target.kind === 'member') {
    const matches = daysOff.members.filter(({ identity }) => identity.id === target.memberId)
    if (matches.length !== 1) return null
    days = matches[0].days
  }

  const scheduled = days.filter((date) => date >= segment.startDate && date <= segment.finishDate).length
  return action === 'add' ? segment.workingDays - scheduled : scheduled
}

export function getSprintMembersOff(daysOff: SprintDaysOff, date: string) {
  return daysOff.members
    .filter((member) => member.days.includes(date))
    .map(({ identity }) => ({
      identity,
      name: identity.displayName?.trim() || identity.uniqueName?.trim() || 'Team member',
    }))
    .sort((left, right) => left.name.localeCompare(right.name))
}

export function getSprintMemberPreview<T>(members: readonly T[]): { visible: T[]; hiddenCount: number } {
  const maxRows = 4
  const visibleCount = members.length > maxRows ? maxRows - 1 : members.length
  return { visible: members.slice(0, visibleCount), hiddenCount: members.length - visibleCount }
}

export function formatCalendarDate(date: Date, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(undefined, options).format(date)
}

