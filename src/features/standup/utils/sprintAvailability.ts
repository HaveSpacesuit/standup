import { toIdentityKeys, type IdentityRef } from '../../../ado/identity'
import type { SprintDaysOff } from '../../../ado/types'
import { formatDateKey } from './dateOnly'

/** Who is working across a sprint, from the days off on its capacity page. Everyone counts the same: capacity per developer isn't modeled. */
export type SprintAvailability = {
  /** How many people the availability covers. */
  memberCount: number
  /** The share of those people working on a calendar day, from 0 to 1. Weekends aren't considered here; callers skip them. */
  workingShare: (day: Date) => number
  /** The "YYYY-MM-DD" days a person is out, soonest first, including the team's days off. Empty for someone not on the capacity page. */
  daysOffFor: (member: IdentityRef) => string[]
}

/** Matches people to the capacity page's entries by account and name, so a member filter can narrow who the share is measured across. */
export function createSprintAvailability(daysOff: SprintDaysOff, members: readonly IdentityRef[]): SprintAvailability {
  const teamDays = new Set(daysOff.teamDays)
  const entries = daysOff.members.map((entry) => ({ keys: toIdentityKeys(entry.identity), days: entry.days }))

  const daysOffFor = (member: IdentityRef): string[] => {
    const memberKeys = new Set(toIdentityKeys(member))
    const days = new Set(teamDays)
    for (const entry of entries) {
      if (entry.keys.some((key) => memberKeys.has(key))) {
        entry.days.forEach((day) => days.add(day))
      }
    }
    return [...days].sort()
  }

  const outDaysByMember = members.map((member) => new Set(daysOffFor(member)))

  return {
    memberCount: members.length,
    workingShare: (day) => {
      const key = formatDateKey(day)
      if (teamDays.has(key)) {
        return 0
      }
      if (outDaysByMember.length === 0) {
        return 1
      }
      return outDaysByMember.filter((days) => !days.has(key)).length / outDaysByMember.length
    },
    daysOffFor,
  }
}
