import { useEffect, useMemo, useState } from 'react'
import type { AdoQueryEngine, TeamIterationOption, TeamMember } from '../../../ado/queryEngine'
import { resolveIterationOwnerTeamName } from '../../../ado/teamIterationsApi'
import type { TeamProfile } from '../../../appSettings'
import { findCalendarMember } from '../utils/sprintCalendar'
import { toErrorMessage } from './queryErrors'

type TeamChoice = { team: TeamProfile; recipientId: string; memberId: string }
type SelectedTeam = TeamChoice & (
  | { status: 'loading' }
  | { status: 'ready'; iterations: TeamIterationOption[] }
  | { status: 'error'; message: string }
)
type Roster = { members: TeamMember[] } | { error: string }

// Capacity is scoped to the sprint owner, not the profile ID or the team used to read the roster.
function calendarKey(team: TeamProfile) {
  return JSON.stringify([team.orgName, team.projectName, resolveIterationOwnerTeamName(team)]).toLowerCase()
}

export function useAdditionalCalendarTeams(
  queryEngine: Pick<AdoQueryEngine, 'getTeamMembers' | 'getTeamIterations'>,
  team: TeamProfile,
  teamOptions: readonly TeamProfile[],
  member: TeamMember | undefined,
) {
  const candidates = useMemo(() => {
    const current = calendarKey(team)
    return teamOptions.filter((option) => option.id !== team.id && calendarKey(option) !== current)
  }, [team, teamOptions])
  const [rosters, setRosters] = useState<Record<string, Roster>>({})
  const [retry, setRetry] = useState(0)
  const [selected, setSelected] = useState<SelectedTeam[]>([])

  useEffect(() => {
    let active = true
    for (const candidate of candidates) {
      function publish(roster: Roster) {
        if (active) setRosters((previous) => ({ ...previous, [candidate.id]: roster }))
      }
      queryEngine.getTeamMembers(candidate).then(
        (members) => publish({ members }),
        (error: unknown) => publish({ error: toErrorMessage(error, 'Team members could not be loaded.') }),
      )
    }
    return () => { active = false }
  }, [candidates, queryEngine, retry])

  const choices: TeamChoice[] = []
  const errors: Array<{ team: TeamProfile; message: string }> = []
  let checking = false
  if (member?.id) {
    // Two profiles can share a sprint owner but have different rosters.
    const matchedCalendars = new Set<string>()
    for (const candidate of candidates) {
      const key = calendarKey(candidate)
      if (matchedCalendars.has(key)) continue
      const roster = rosters[candidate.id]
      if (!roster) {
        checking = true
        continue
      }
      if ('error' in roster) {
        errors.push({ team: candidate, message: roster.error })
        continue
      }
      const match = findCalendarMember(roster.members, member)
      if (!match?.id) continue
      matchedCalendars.add(key)
      choices.push({ team: candidate, recipientId: member.id, memberId: match.id })
    }
  }

  // Consent is specific to both roster entries. Changing person, leaving Add, or losing a match clears it.
  const verified = selected.filter((entry) => entry.recipientId === member?.id
    && choices.some((choice) => choice.team.id === entry.team.id && choice.memberId === entry.memberId
      && calendarKey(choice.team) === calendarKey(entry.team)))
  if (verified.length !== selected.length) setSelected(verified)

  function toggle(choice: TeamChoice, checked: boolean) {
    const request: SelectedTeam = { ...choice, status: 'loading' }
    setSelected((previous) => {
      const others = previous.filter((entry) => entry.team.id !== choice.team.id)
      return checked ? [...others, request] : others
    })
    if (!checked) return

    // A late response cannot reselect an unchecked team or follow a change of person.
    function complete(result: SelectedTeam) {
      setSelected((previous) => {
        const index = previous.indexOf(request)
        return index < 0 ? previous : previous.with(index, result)
      })
    }
    queryEngine.getTeamIterations(choice.team).then(
      (iterations) => complete({ ...choice, status: 'ready', iterations }),
      (error: unknown) => complete({ ...choice, status: 'error', message: toErrorMessage(error, 'Sprints could not be loaded.') }),
    )
  }

  return { choices, checking, errors, selected, toggle, retryRosters: () => setRetry((value) => value + 1) }
}
