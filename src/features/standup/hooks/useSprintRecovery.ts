import { useMemo } from 'react'
import type { ResolvedWorkItemAssignee, TeamIterationOption, TeamMember, WorkItemSummary } from '../../../ado/types'
import type { TagRule } from '../../../ado/workItemStatus'
import type { BoardRowVisibilityOptions } from '../utils/boardRowVisibility'
import { getPlanningLanes, getSprintRecovery, type SprintRecovery } from '../utils/sprintRecoveryInput'
import type { CardChangeDetail } from './useAdoHistoryHighlights'
import type { SprintDaysOffState } from './useSprintDaysOff'

type UseSprintRecoveryArgs = {
  members: readonly TeamMember[]
  /** Every card on the board, however the quick filter or member filter narrows what is shown. */
  items: readonly WorkItemSummary[]
  workItemAssignees: Record<number, ResolvedWorkItemAssignee>
  changeHighlightsByItemId: Record<number, string>
  changeDetailsByItemId: Record<number, CardChangeDetail>
  visibility: BoardRowVisibilityOptions
  sprint: { name: string; startDate?: string; finishDate?: string } | null
  teamIterations: readonly TeamIterationOption[]
  tagRules: TagRule[]
  daysOff: SprintDaysOffState
}

/**
 * Who has room in the current sprint and which ideas could get it back on track. The lane labels, Quick assign and the
 * recovery panel share this one plan. It waits for the sprint's days off, so labels don't shift when they arrive.
 */
export function useSprintRecovery({
  members,
  items,
  workItemAssignees,
  changeHighlightsByItemId,
  changeDetailsByItemId,
  visibility,
  sprint,
  teamIterations,
  tagRules,
  daysOff,
}: UseSprintRecoveryArgs): SprintRecovery | null {
  const sprintName = sprint?.name
  const sprintStart = sprint?.startDate
  const sprintFinish = sprint?.finishDate
  const { hideUsersWithNoActivity, hideUsersWithOnlyStaleDoneWork } = visibility

  return useMemo(() => {
    if (daysOff.status === 'loading' || !sprintName) {
      return null
    }

    const lanes = getPlanningLanes({
      members,
      items,
      workItemAssignees,
      changeHighlightsByItemId,
      visibility: { hideUsersWithNoActivity, hideUsersWithOnlyStaleDoneWork },
    })
    return getSprintRecovery({
      items,
      lanes,
      workItemAssignees,
      changeDetailsByItemId,
      sprint: { name: sprintName, startDate: sprintStart, finishDate: sprintFinish },
      teamIterations,
      tagRules,
      daysOff: daysOff.status === 'ready' ? daysOff.daysOff : undefined,
      today: new Date(),
    })
  }, [
    changeDetailsByItemId,
    changeHighlightsByItemId,
    daysOff,
    hideUsersWithNoActivity,
    hideUsersWithOnlyStaleDoneWork,
    items,
    members,
    sprintFinish,
    sprintName,
    sprintStart,
    tagRules,
    teamIterations,
    workItemAssignees,
  ])
}
