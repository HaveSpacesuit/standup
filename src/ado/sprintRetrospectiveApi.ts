import type { TeamProfile } from '../appSettings'
import { mapWithConcurrency } from './concurrency'
import type { AdoRequestClient } from './httpClient'
import type { WorkItemUpdate } from './types'
import { buildIterationMembershipWiql } from './wiql'
import { fetchWorkItemIdsByWiql } from './workItemsApi'
import {
  classifyRetrospectiveItem,
  getSprintSnapshotTimes,
  getSprintWindow,
  type RetrospectiveItem,
  type RetrospectiveScope,
  type RetrospectiveSprint,
  type SprintRetrospective,
} from '../features/standup/utils/sprintRetrospective'

/**
 * Every item in the sprint under the team's area path at any local midnight from kickoff to close. WIQL can't ask
 * whether an iteration path ever held a value, so daily ASOF snapshots stand in; only an item added and removed between
 * two midnights is missed.
 */
export async function fetchSprintMembershipIds(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'areaPath'>,
  sprint: RetrospectiveSprint,
  signal?: AbortSignal,
  now = Date.now(),
): Promise<number[]> {
  const times = getSprintSnapshotTimes(sprint).filter((time) => time <= now)
  const snapshots = await mapWithConcurrency(times, 4, (time) => fetchWorkItemIdsByWiql(
    client,
    team,
    buildIterationMembershipWiql(team.projectName, team.areaPath, sprint.path, [], new Date(time).toISOString()),
    signal,
    true,
  ))
  return [...new Set(snapshots.flat())].sort((a, b) => a - b)
}

/** Replays each item's history to place it in the sprint. Items whose history can't be read are listed, not guessed. */
export async function loadSprintRetrospective(
  ids: readonly number[],
  loadUpdates: (id: number) => Promise<WorkItemUpdate[]>,
  sprint: RetrospectiveSprint,
  scope: RetrospectiveScope,
): Promise<SprintRetrospective> {
  const window = getSprintWindow(sprint)
  if (!window) throw new Error(`${sprint.name} has no usable start and end dates.`)
  const unreadItemIds: number[] = []
  const results = await mapWithConcurrency([...ids], 6, async (id) => {
    try {
      return classifyRetrospectiveItem(id, await loadUpdates(id), sprint, scope)
    } catch {
      unreadItemIds.push(id)
      return null
    }
  })
  return {
    sprint,
    ...window,
    items: results.filter((item): item is RetrospectiveItem => item !== null),
    unreadItemIds: unreadItemIds.sort((a, b) => a - b),
  }
}
