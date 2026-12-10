import { useEffect, useState } from 'react'
import type { AdoQueryEngine, IterationWindowInfo, SprintDaysOff } from '../../../ado/queryEngine'
import type { TeamProfile } from '../../../appSettings'

export type SprintDaysOffState =
  | { status: 'loading' }
  | { status: 'ready'; daysOff: SprintDaysOff }
  | { status: 'unavailable' }

const LOADING: SprintDaysOffState = { status: 'loading' }
const UNAVAILABLE: SprintDaysOffState = { status: 'unavailable' }

type UseSprintDaysOffArgs = {
  adoQueryEngine: AdoQueryEngine | null
  team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>
  iteration: IterationWindowInfo['current']
  reloadNonce: number
}

type LoadedState = { requestKey: string; queryEngine: AdoQueryEngine; state: SprintDaysOffState }

/**
 * The current sprint's days off, from its capacity page. A failed read is not an error the page shows:
 * callers fall back to plain working days. A refresh keeps the last days off in place while it reloads.
 */
export function useSprintDaysOff({ adoQueryEngine, team, iteration, reloadNonce }: UseSprintDaysOffArgs): SprintDaysOffState {
  const iterationId = iteration?.id
  const startDate = iteration?.startDate
  const finishDate = iteration?.finishDate
  const requestKey = JSON.stringify([team.id, team.orgName, team.projectName, team.teamName, team.iterationPath, iterationId, startDate, finishDate])
  const [loaded, setLoaded] = useState<LoadedState | null>(null)

  useEffect(() => {
    if (!adoQueryEngine || !iterationId) {
      return
    }

    let cancelled = false
    adoQueryEngine
      .getSprintDaysOff(team, { id: iterationId, startDate, finishDate })
      .then(
        (daysOff) => !cancelled && setLoaded({ requestKey, queryEngine: adoQueryEngine, state: { status: 'ready', daysOff } }),
        () => !cancelled && setLoaded({ requestKey, queryEngine: adoQueryEngine, state: UNAVAILABLE }),
      )

    return () => {
      cancelled = true
    }
    // The team's settings are in the request key, so the team object itself needn't retrigger the load.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adoQueryEngine, requestKey, reloadNonce])

  if (!adoQueryEngine || !iterationId) {
    return UNAVAILABLE
  }

  return loaded?.requestKey === requestKey && loaded.queryEngine === adoQueryEngine ? loaded.state : LOADING
}
