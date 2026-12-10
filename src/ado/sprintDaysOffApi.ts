import type { TeamProfile } from '../appSettings'
import { formatDateKey, parseDateOnly } from '../features/standup/utils/dateOnly'
import type { AdoRequestClient } from './httpClient'
import { fetchTeamId } from './teamIterationsApi'
import type { IterationInfo, SprintDaysOff } from './types'

type RawDayRange = { start?: string; end?: string }

// Only days off are modeled here; the capacity response's per-activity capacity is never read.
type RawTeamCapacity = {
  teamMembers?: Array<{
    teamMember?: { id?: string; displayName?: string; uniqueName?: string }
    daysOff?: RawDayRange[]
  }>
}

type RawTeamDaysOff = { daysOff?: RawDayRange[] }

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
  const first = parseDateOnly(iteration.startDate)
  const last = parseDateOnly(iteration.finishDate)
  if (!iteration.id || !first || !last || last < first) {
    throw new Error('The sprint’s ID or dates are unavailable, so its days off can’t be read.')
  }

  const teamId = await fetchTeamId(client, team, signal)
  if (!teamId) {
    throw new Error('The team could not be found, so the sprint’s days off can’t be read.')
  }

  const path = `/${encodeURIComponent(team.projectName)}/${encodeURIComponent(teamId)}/_apis/work/teamsettings/iterations/${encodeURIComponent(iteration.id)}`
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
