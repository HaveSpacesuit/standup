import { useEffect, useState } from 'react'
import type { CurrentUser } from '../../../ado/currentUserApi'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { TeamProfile } from '../../../appSettings'

export type CurrentUserState =
  | { status: 'loading' }
  | { status: 'ready'; user: CurrentUser }
  | { status: 'unavailable' }

const LOADING: CurrentUserState = { status: 'loading' }
const UNAVAILABLE: CurrentUserState = { status: 'unavailable' }

type LoadedState = { orgName: string; queryEngine: AdoQueryEngine; state: CurrentUserState }

/** Who is signed in, which Azure DevOps reports per organization. A failed read leaves the page without "me" rather than erroring. */
export function useCurrentUser(adoQueryEngine: AdoQueryEngine | null, team: Pick<TeamProfile, 'orgName'>): CurrentUserState {
  const { orgName } = team
  const [loaded, setLoaded] = useState<LoadedState | null>(null)

  useEffect(() => {
    if (!adoQueryEngine || !orgName) {
      return
    }

    let cancelled = false
    adoQueryEngine.getCurrentUser({ orgName }).then(
      (user) => !cancelled && setLoaded({ orgName, queryEngine: adoQueryEngine, state: user ? { status: 'ready', user } : UNAVAILABLE }),
      () => !cancelled && setLoaded({ orgName, queryEngine: adoQueryEngine, state: UNAVAILABLE }),
    )

    return () => {
      cancelled = true
    }
  }, [adoQueryEngine, orgName])

  if (!adoQueryEngine || !orgName) {
    return UNAVAILABLE
  }

  return loaded?.orgName === orgName && loaded.queryEngine === adoQueryEngine ? loaded.state : LOADING
}
