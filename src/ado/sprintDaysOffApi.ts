import type { TeamProfile } from '../appSettings'
import { formatDateKey, parseDateOnly } from '../features/standup/utils/dateOnly'
import { AdoWriteError, type AdoRequestClient } from './httpClient'
import type { IdentityRef } from './identity'
import { fetchTeamId } from './teamIterationsApi'
import type { IterationInfo, SprintDaysOff, SprintDaysOffChange } from './types'

type RawDayRange = { start?: string; end?: string }

// Only days off are modeled here; the capacity response's per-activity capacity is never read.
type RawTeamCapacity = {
  teamMembers?: Array<{
    teamMember?: IdentityRef & { id?: string }
    activities?: unknown[]
    daysOff?: RawDayRange[]
  }>
}

type RawTeamDaysOff = { daysOff?: RawDayRange[] }

type RawSprintDaysOff = {
  capacity: RawTeamCapacity
  teamDaysOff: RawTeamDaysOff
  path: string
}

function getSprintDaysOffPath(
  iteration: Pick<IterationInfo, 'id' | 'startDate' | 'finishDate'>,
) {
  const first = parseDateOnly(iteration.startDate)
  const last = parseDateOnly(iteration.finishDate)
  if (!iteration.id || !first || !last || last < first) {
    throw new Error('The sprint’s ID or dates are unavailable, so its days off can’t be read.')
  }

  return {
    first,
    last,
    iterationPath: `/_apis/work/teamsettings/iterations/${encodeURIComponent(iteration.id)}`,
  }
}

async function fetchRawSprintDaysOff(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
  iteration: Pick<IterationInfo, 'id' | 'startDate' | 'finishDate'>,
  signal?: AbortSignal,
): Promise<RawSprintDaysOff> {
  const { iterationPath } = getSprintDaysOffPath(iteration)
  const teamId = await fetchTeamId(client, team, signal)
  if (!teamId) {
    throw new Error('The team could not be found, so the sprint’s days off can’t be read.')
  }

  const path = `/${encodeURIComponent(team.projectName)}/${encodeURIComponent(teamId)}${iterationPath}`
  const [capacity, teamDaysOff] = await Promise.all([
    client.request<RawTeamCapacity>({
      method: 'GET', orgName: team.orgName, path: `${path}/capacities`, params: { 'api-version': '7.1' }, signal,
    }),
    client.request<RawTeamDaysOff>({
      method: 'GET', orgName: team.orgName, path: `${path}/teamdaysoff`, params: { 'api-version': '7.1' }, signal,
    }),
  ])
  return { capacity, teamDaysOff, path }
}

function parseRawDateKey(value: string | undefined, field: string): string {
  const key = value?.slice(0, 10)
  const date = parseDateOnly(key)
  if (!key || !date || formatDateKey(date) !== key) {
    throw new Error(`Azure DevOps returned an invalid ${field} date. Nothing was changed.`)
  }
  return key
}

function expandDateRanges(ranges: RawDayRange[] | undefined): Set<string> {
  if (ranges === undefined) return new Set()
  if (!Array.isArray(ranges)) {
    throw new Error('Azure DevOps returned invalid days-off data. Nothing was changed.')
  }

  const days = new Set<string>()
  for (const range of ranges) {
    const start = parseRawDateKey(range?.start, 'start')
    const end = parseRawDateKey(range?.end ?? range?.start, 'end')
    if (end < start) {
      throw new Error('Azure DevOps returned a reversed days-off range. Nothing was changed.')
    }

    for (let day = parseDateOnly(start)!; formatDateKey(day) <= end; day.setDate(day.getDate() + 1)) {
      days.add(formatDateKey(day))
    }
  }
  return days
}

function expandCompleteWeekdays(ranges: RawDayRange[] | undefined, first: Date, last: Date): string[] {
  const firstKey = formatDateKey(first)
  const lastKey = formatDateKey(last)
  return [...expandDateRanges(ranges)]
    .filter((key) => key >= firstKey && key <= lastKey)
    .filter((key) => {
      const date = parseDateOnly(key)!
      return date.getDay() !== 0 && date.getDay() !== 6
    })
    .sort()
}

function compressDateRanges(days: ReadonlySet<string>): RawDayRange[] {
  const sorted = [...days].sort()
  const ranges: RawDayRange[] = []
  for (const key of sorted) {
    const last = ranges.at(-1)
    if (last?.end) {
      const next = parseDateOnly(last.end)!
      next.setDate(next.getDate() + 1)
      if (formatDateKey(next) === key) {
        last.end = `${key}T00:00:00Z`
        continue
      }
    }
    ranges.push({ start: `${key}T00:00:00Z`, end: `${key}T00:00:00Z` })
  }
  return ranges
}

function applyDateRangeChange(
  existing: Set<string>,
  change: Pick<SprintDaysOffChange, 'action' | 'startDate' | 'finishDate'>,
  iteration: Pick<IterationInfo, 'startDate' | 'finishDate'>,
): Set<string> {
  const start = parseRawDateKey(change.startDate, 'requested start')
  const finish = parseRawDateKey(change.finishDate, 'requested end')
  const sprintStart = parseRawDateKey(iteration.startDate, 'sprint start')
  const sprintFinish = parseRawDateKey(iteration.finishDate, 'sprint end')
  if (finish < start || start < sprintStart || finish > sprintFinish) {
    throw new Error('The requested dates are outside this sprint. Refresh the calendar and try again.')
  }

  const result = new Set(existing)
  for (let day = parseDateOnly(start)!; formatDateKey(day) <= finish; day.setDate(day.getDate() + 1)) {
    if (day.getDay() === 0 || day.getDay() === 6) continue
    const key = formatDateKey(day)
    if (change.action === 'add') result.add(key)
    else result.delete(key)
  }
  return result
}

function getTargetDays(data: RawSprintDaysOff, change: SprintDaysOffChange): { days: Set<string>; activities?: unknown[]; path: string } {
  if (change.target.kind === 'team') {
    if (!Array.isArray(data.teamDaysOff.daysOff)) {
      throw new Error('Azure DevOps did not return the team days-off schedule. No changes were made.')
    }
    return { days: expandDateRanges(data.teamDaysOff.daysOff), path: `${data.path}/teamdaysoff` }
  }

  const members = data.capacity.teamMembers ?? []
  const memberId = change.target.memberId
  const matches = members.filter((member) => member.teamMember?.id === memberId)
  if (matches.length !== 1) {
    throw new Error('This person isn’t uniquely listed in the sprint’s capacity. No changes were made.')
  }
  const member = matches[0]
  if (!Array.isArray(member.activities)) {
    throw new Error('This person’s sprint activities could not be read, so they were left unchanged.')
  }
  if (!Array.isArray(member.daysOff)) {
    throw new Error('This person’s days-off schedule could not be read, so no changes were made.')
  }

  return {
    days: expandDateRanges(member.daysOff),
    activities: member.activities,
    path: `${data.path}/capacities/${encodeURIComponent(memberId)}`,
  }
}

function sameDays(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((day) => right.has(day))
}

export class SprintDaysOffNotSavedError extends Error {
  constructor() {
    super('Azure DevOps did not save the days off. The PAT may be missing Work (Read & write) scope or the account may not have permission to edit sprint capacity. Nothing was changed.')
    this.name = 'SprintDaysOffNotSavedError'
  }
}

/** Expands inclusive date ranges into the weekdays that fall inside the sprint, using each range's date part so no time zone shifts a day. */
function expandWeekdays(ranges: RawDayRange[] | undefined, first: Date, last: Date): string[] {
  const days = new Set<string>()
  for (const range of Array.isArray(ranges) ? ranges : []) {
    const start = parseDateOnly(range?.start)
    const end = parseDateOnly(range?.end ?? range?.start)
    if (!start || !end) {
      continue
    }

    const from = start > first ? start : first
    const to = end < last ? end : last
    for (let day = from; day <= to; day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) {
      if (day.getDay() !== 0 && day.getDay() !== 6) {
        days.add(formatDateKey(day))
      }
    }
  }

  return [...days].sort()
}

/**
 * Reads the days off set on a sprint's capacity page: the team's days off and each member's.
 * Either request failing leaves the other's days in place; it only throws when both fail.
 */
export async function fetchSprintDaysOff(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
  iteration: Pick<IterationInfo, 'id' | 'startDate' | 'finishDate'>,
  signal?: AbortSignal,
): Promise<SprintDaysOff> {
  const { first, last, iterationPath } = getSprintDaysOffPath(iteration)
  const teamId = await fetchTeamId(client, team, signal)
  if (!teamId) throw new Error('The team could not be found, so the sprint’s days off can’t be read.')

  const path = `/${encodeURIComponent(team.projectName)}/${encodeURIComponent(teamId)}${iterationPath}`
  const [capacity, teamDaysOff] = await Promise.allSettled([
    client.request<RawTeamCapacity>({ method: 'GET', orgName: team.orgName, path: `${path}/capacities`, params: { 'api-version': '7.1' }, signal }),
    client.request<RawTeamDaysOff>({ method: 'GET', orgName: team.orgName, path: `${path}/teamdaysoff`, params: { 'api-version': '7.1' }, signal }),
  ])
  if (capacity.status === 'rejected' && teamDaysOff.status === 'rejected') {
    throw capacity.reason
  }

  const rawMembers = capacity.status === 'fulfilled' && Array.isArray(capacity.value?.teamMembers) ? capacity.value.teamMembers : []
  return {
    teamDays: teamDaysOff.status === 'fulfilled' ? expandWeekdays(teamDaysOff.value?.daysOff, first, last) : [],
    members: rawMembers.flatMap((entry) => {
      const displayName = entry?.teamMember?.displayName?.trim() || undefined
      const uniqueName = entry?.teamMember?.uniqueName?.trim() || undefined
      const days = expandWeekdays(entry?.daysOff, first, last)
      if (days.length === 0 || (!displayName && !uniqueName)) {
        return []
      }

      return [{ identity: { id: entry?.teamMember?.id?.trim() || undefined, displayName, uniqueName }, days }]
    }),
  }
}

/** Reads both capacity endpoints; unlike the forecast read, a calendar needs complete data before showing totals or edits. */
export async function fetchSprintDaysOffForCalendar(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
  iteration: Pick<IterationInfo, 'id' | 'startDate' | 'finishDate'>,
  signal?: AbortSignal,
): Promise<SprintDaysOff> {
  const raw = await fetchRawSprintDaysOff(client, team, iteration, signal)
  const { first, last } = getSprintDaysOffPath(iteration)
  if (!raw.capacity || !Array.isArray(raw.capacity.teamMembers) || !raw.teamDaysOff
    || !Array.isArray(raw.teamDaysOff.daysOff)) {
    throw new Error('Azure DevOps returned incomplete sprint capacity data. Calendar totals and edits are unavailable.')
  }
  const rawMembers = raw.capacity.teamMembers
  return {
    teamDays: expandCompleteWeekdays(raw.teamDaysOff.daysOff, first, last),
    members: rawMembers.flatMap((entry) => {
      const displayName = entry?.teamMember?.displayName?.trim() || undefined
      const uniqueName = entry?.teamMember?.uniqueName?.trim() || undefined
      const days = expandCompleteWeekdays(entry?.daysOff, first, last)
      if (!entry?.teamMember?.id && !displayName && !uniqueName) return []
      return [{
        identity: { id: entry.teamMember?.id?.trim() || undefined, displayName, uniqueName, imageUrl: entry.teamMember?.imageUrl },
        days,
      }]
    }),
  }
}

async function saveDaysOff(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
  iteration: Pick<IterationInfo, 'id' | 'startDate' | 'finishDate'>,
  change: SprintDaysOffChange,
  target: ReturnType<typeof getTargetDays>,
  expected: ReadonlySet<string>,
): Promise<void> {
  const request = {
    method: 'PATCH' as const,
    orgName: team.orgName,
    path: target.path,
    params: { 'api-version': '7.1' },
    body: change.target.kind === 'team'
      ? { daysOff: compressDateRanges(expected) }
      : { activities: target.activities, daysOff: compressDateRanges(expected) },
  }

  let writeError: unknown
  try {
    await client.request<unknown>(request)
  } catch (error) {
    writeError = error
  }

  if (writeError instanceof AdoWriteError && writeError.accessDenied) {
    throw writeError.as('daysOff')
  }

  let after: RawSprintDaysOff
  try {
    after = await fetchRawSprintDaysOff(client, team, iteration)
  } catch {
    throw new Error('The days-off update could not be confirmed. Check this sprint in Azure DevOps before retrying.')
  }

  const observed = getTargetDays(after, change).days
  if (sameDays(observed, expected)) return
  if (!sameDays(observed, target.days)) {
    throw new Error('This sprint’s days off changed while you were editing. Refresh the calendar and review the current dates before trying again.')
  }
  if (writeError instanceof AdoWriteError) throw writeError.as('daysOff')
  if (writeError) throw new SprintDaysOffNotSavedError()

  throw new Error('Azure DevOps returned a different days-off schedule than requested. Refresh the calendar and verify the sprint in Azure DevOps.')
}

/** Saves one schedule, returning an undo for only the dates this write changed, or null if it changed nothing. */
export async function updateSprintDaysOffRange(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
  iteration: Pick<IterationInfo, 'id' | 'startDate' | 'finishDate'>,
  change: SprintDaysOffChange,
): Promise<(() => Promise<void>) | null> {
  const before = getTargetDays(await fetchRawSprintDaysOff(client, team, iteration), change)
  const expected = applyDateRangeChange(before.days, change, iteration)
  if (sameDays(before.days, expected)) return null
  await saveDaysOff(client, team, iteration, change, before, expected)

  const adding = change.action === 'add'
  const affected = adding ? [...expected].filter((day) => !before.days.has(day)) : [...before.days].filter((day) => !expected.has(day))
  return async () => {
    const current = getTargetDays(await fetchRawSprintDaysOff(client, team, iteration), change)
    if (current.path !== before.path || affected.some((day) => current.days.has(day) !== adding)) {
      throw new Error('The saved days off changed in Azure DevOps. This schedule was not undone.')
    }

    const restored = new Set(current.days)
    for (const day of affected) {
      if (adding) restored.delete(day)
      else restored.add(day)
    }
    await saveDaysOff(client, team, iteration, change, current, restored)
  }
}
