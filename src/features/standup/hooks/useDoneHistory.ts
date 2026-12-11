import { useCallback, useEffect, useState } from 'react'
import { buildTeamMemberLookup } from '../../../ado/assigneeResolver'
import { mapWithConcurrency } from '../../../ado/concurrency'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { ResolvedWorkItemAssignee, TeamMember, WorkItemSummary } from '../../../ado/types'
import type { TeamProfile } from '../../../appSettings'
import { isAbortError, toErrorMessage } from './queryErrors'

const ASSIGNEE_RESOLUTION_CONCURRENCY = 8

export type DoneHistoryState = {
  status: 'idle' | 'loading' | 'ready' | 'error'
  /** The finished items of the sprint, whoever has them now. The page keeps the ones in the viewer's Development row. */
  items: WorkItemSummary[]
  assignees: Record<number, ResolvedWorkItemAssignee>
  error: string | null
}

type StoredState = DoneHistoryState & { key: string }

const IDLE: DoneHistoryState = { status: 'idle', items: [], assignees: {}, error: null }
const LOADING: DoneHistoryState = { ...IDLE, status: 'loading' }

type UseDoneHistoryOptions = {
  queryEngine: AdoQueryEngine | null
  team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'> | undefined
  /** Whether the viewer asked for finished items from before the current sprint. Nothing is read until they do. */
  enabled: boolean
  /** The sprint to look back at, which the board's own current-sprint items do not cover. */
  iterationPath: string | null
  members: readonly TeamMember[]
  /** Changes when the team's data is refreshed, which clears the engine's cache. */
  reloadKey: number | null
}

/**
 * The finished items of an earlier sprint that the signed-in user was ever assigned, with the Development row each sits in.
 * It reads on demand only: a developer with a long history would otherwise load years of finished work on every visit.
 */
export function useDoneHistory({ queryEngine, team, enabled, iterationPath, members, reloadKey }: UseDoneHistoryOptions): DoneHistoryState & { retry: () => void } {
  const [stored, setStored] = useState<StoredState | null>(null)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((current) => current + 1), [])

  const teamId = team?.id
  const orgName = team?.orgName
  const projectName = team?.projectName
  const areaPath = team?.areaPath
  const key = enabled && queryEngine && teamId && iterationPath ? `${teamId}|${iterationPath.toLowerCase()}` : null

  useEffect(() => {
    if (!queryEngine || !key || !iterationPath || !teamId || !orgName || !projectName || areaPath === undefined) {
      return
    }

    const abortController = new AbortController()
    const profile = { id: teamId, orgName, projectName, areaPath }
    const lookup = buildTeamMemberLookup(members)
    // A reload keeps the items on screen; a different team or sprint starts empty.
    const keepFrom = (current: StoredState | null) => (current?.key === key ? current : null)
    setStored((current) => ({ ...LOADING, items: keepFrom(current)?.items ?? [], assignees: keepFrom(current)?.assignees ?? {}, key }))

    queryEngine.getDoneItemsEverAssignedToMe(profile, [iterationPath])
      .then(async (items) => {
        const resolved = await mapWithConcurrency(
          items,
          ASSIGNEE_RESOLUTION_CONCURRENCY,
          async (item) => [item.id, await queryEngine.resolveWorkItemAssignee(profile, lookup, item, abortController.signal)] as const,
        )
        return { items, assignees: Object.fromEntries(resolved) as Record<number, ResolvedWorkItemAssignee> }
      })
      .then((result) => {
        if (!abortController.signal.aborted) {
          setStored({ ...result, status: 'ready', error: null, key })
        }
      })
      .catch((error: unknown) => {
        if (abortController.signal.aborted || isAbortError(error)) {
          return
        }

        setStored((current) => ({
          status: 'error',
          items: keepFrom(current)?.items ?? [],
          assignees: keepFrom(current)?.assignees ?? {},
          error: toErrorMessage(error, 'Unknown error while loading finished items.'),
          key,
        }))
      })

    return () => abortController.abort()
  }, [queryEngine, key, iterationPath, teamId, orgName, projectName, areaPath, members, reloadKey, attempt])

  const current = !key ? IDLE : stored?.key === key ? stored : LOADING
  return { status: current.status, items: current.items, assignees: current.assignees, error: current.error, retry }
}
