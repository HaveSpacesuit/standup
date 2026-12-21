import { useMemo, useRef, useState } from 'react'
import type { AdoQueryEngine, WorkItemSummary } from '../../../ado/queryEngine'
import { normalizeTagRulePattern, type TagRule } from '../../../ado/workItemStatus'
import { normalizeTags } from '../../../ado/workItemUpdateApi'
import type { TeamProfile } from '../../../appSettings'
import { applyTagRulesToItem } from '../utils/boardFilters'
import { DEFAULT_EFFORT_SUGGESTIONS, type AssignmentOptions } from '../utils/assignmentOptions'
import { getAssignmentMemberRows } from '../utils/assignmentMembers'
import type { CardHighlightOptions } from '../utils/cardHighlightOptions'
import { inboxNeedsBoard, type TeamInboxSourceId } from '../utils/inboxPreferences'
import { createSprintAvailability } from '../utils/sprintAvailability'
import { createDefaultTriageOptions, getTriageQueryOptions, type TriageQueryOptions, type TriageSettings } from '../utils/triageOptions'
import { getQueueParentSuggestions } from '../utils/workItemLinkEditing'
import { useAdoHistoryHighlights } from './useAdoHistoryHighlights'
import { useAssignmentQueryFilters } from './useAssignmentQueryFilters'
import { useEffortFlowHistory } from './useEffortFlowHistory'
import { useIterationRolloverFlags } from './useIterationRolloverFlags'
import { useProjectWorkItemStates } from './useProjectWorkItemStates'
import { usePullRequestBoardItems } from './usePullRequestBoardItems'
import { useSprintDaysOff } from './useSprintDaysOff'
import { useSprintRecovery } from './useSprintRecovery'
import { useSprintScopeChanges } from './useSprintScopeChanges'
import { useTeamData } from './useTeamData'
import { useTeamDataSyncedAt } from './useTeamDataSyncedAt'
import { useTeamIterations } from './useTeamIterations'
import { useTriageItems } from './useTriageItems'
import { useWorkItemAssignees } from './useWorkItemAssignees'
import { useWorkItemEditor, type WorkItemLinkSuggestions } from './useWorkItemEditor'

const NO_ITEMS: WorkItemSummary[] = []
const DEFAULT_TRIAGE_OPTIONS = createDefaultTriageOptions()

type UseTeamInboxDataArgs = {
  /** Null while there is no connection to Azure DevOps; nothing is read then. */
  queryEngine: AdoQueryEngine | null
  team: TeamProfile
  /** The team sources that are on. A source that is off reads nothing, so the board loads only for My pull requests or Sprint actions. */
  sources: readonly TeamInboxSourceId[]
  tagRulesByTeam: Record<string, TagRule[]>
  assignmentOptionsByTeam: Record<string, AssignmentOptions>
  cardHighlightOptions?: CardHighlightOptions
  triageSettingsByTeam: Record<string, TriageSettings>
}

/**
 * One team's data for the Inbox: its Development board and what Sprint actions reads from it, the Triage queue, and the
 * editor that changes a work item in place. It reads what the team's sources need, and none of the Development page's
 * quick or member filter applies, so the sections match the team's real sprint however that page was last filtered.
 */
export function useTeamInboxData({
  queryEngine,
  team,
  sources,
  tagRulesByTeam,
  assignmentOptionsByTeam,
  cardHighlightOptions,
  triageSettingsByTeam,
}: UseTeamInboxDataArgs) {
  const boardOn = inboxNeedsBoard(sources)
  const sprintOn = sources.includes('sprint')
  const triageOn = sources.includes('triage')

  const [developmentReloadNonce, setDevelopmentReloadNonce] = useState(0)
  const [triageReloadNonce, setTriageReloadNonce] = useState(0)
  const [iterationsReloadNonce, setIterationsReloadNonce] = useState(0)
  const forceRefreshRef = useRef(false)

  // A rule without a match applies to nothing, so it is left out; keyed by value, like the board's.
  const tagRulesKey = JSON.stringify((tagRulesByTeam[team.id] ?? []).filter((rule) => normalizeTagRulePattern(rule.tag)))
  const tagRules = useMemo(() => JSON.parse(tagRulesKey) as TagRule[], [tagRulesKey])

  const {
    iterations: teamIterations,
    iterationsLoading: teamIterationsLoading,
    iterationsError: teamMetadataIterationsError,
  } = useTeamIterations({ adoQueryEngine: queryEngine, selectedTeam: team, reloadNonce: iterationsReloadNonce })
  const boardEngine = boardOn && !teamIterationsLoading && !teamMetadataIterationsError ? queryEngine : null
  const sprintEngine = sprintOn ? boardEngine : null

  const { selectedAssignmentIterationPaths, useDefaultAssignmentIterationWindow, selectedAssignmentWorkItemTypes } = useAssignmentQueryFilters({
    selectedTeamId: team.id,
    teamIterations,
    assignmentOptionsByTeam,
  })

  const {
    members,
    membersLoading,
    membersError,
    workItems,
    workItemsLoading,
    workItemsError,
    iterationWindowError,
    currentIteration,
    iterationWindow,
  } = useTeamData({
    adoQueryEngine: boardEngine,
    selectedTeam: team,
    reloadNonce: developmentReloadNonce,
    forceRefreshRef,
    includeWorkItemTypes: selectedAssignmentWorkItemTypes,
    includeIterationPaths: selectedAssignmentIterationPaths,
    useDefaultIterationWindow: useDefaultAssignmentIterationWindow,
  })
  const boardError = teamMetadataIterationsError ?? iterationWindowError ?? membersError ?? workItemsError

  const filteredWorkItems = useMemo(
    () => workItems.map((item) => applyTagRulesToItem(item, tagRules)).filter((item): item is WorkItemSummary => item !== null),
    [workItems, tagRules],
  )
  const { pullRequestBoardItems, pullRequestBoardItemsLoading } = usePullRequestBoardItems({
    adoQueryEngine: boardEngine,
    selectedTeam: team,
    currentIteration,
    members,
    membersLoading,
    membersError,
    workItems: filteredWorkItems,
    workItemsLoading,
    workItemsError,
  })
  const boardItems = useMemo(() => {
    // The unlinked-PR query can go stale relative to the work items on the board, so drop any standalone PR card whose
    // PR is already linked to a work item card.
    const linkedPullRequestIds = new Set(
      filteredWorkItems.flatMap((item) => [
        ...(item.linkedPullRequestIds ?? []),
        ...(item.activePullRequests ?? []).map((pullRequest) => pullRequest.id),
      ]),
    )
    const standalone = pullRequestBoardItems.filter((item) => item.pullRequest === undefined || !linkedPullRequestIds.has(item.pullRequest.id))
    return [...filteredWorkItems, ...standalone]
  }, [filteredWorkItems, pullRequestBoardItems])

  const { workItemAssignees, assigneesLoading } = useWorkItemAssignees({
    adoQueryEngine: boardEngine,
    team,
    members,
    membersLoading,
    membersError,
    workItems: boardItems,
    workItemsLoading: workItemsLoading || pullRequestBoardItemsLoading,
    workItemsError,
  })

  const historyTeam = useMemo(
    () => ({ orgName: team.orgName, projectName: team.projectName, repoName: team.repoName }),
    [team.orgName, team.projectName, team.repoName],
  )
  const rolledOverItemIds = useIterationRolloverFlags({
    adoQueryEngine: boardEngine,
    team: historyTeam,
    workItems: boardItems,
    iterationWindow,
    teamIterations,
  })

  // What Sprint actions reads, which My pull requests alone does not need.
  const { highlightsByItemId: changeHighlightsByItemId, changeDetailsByItemId } = useAdoHistoryHighlights({
    adoQueryEngine: sprintEngine,
    team: historyTeam,
    tagRules,
    workItems: boardItems,
    cardHighlightOptions,
  })
  const currentSprintItems = useMemo(
    () => (currentIteration ? boardItems.filter((item) => item.sprintName === currentIteration.name) : boardItems),
    [boardItems, currentIteration],
  )
  const sprintScope = useSprintScopeChanges({
    adoQueryEngine: sprintEngine,
    team,
    currentIteration,
    includeWorkItemTypes: selectedAssignmentWorkItemTypes,
    tagRules,
    members,
    quickFilterInput: '',
    selectedMemberFilter: '',
    reloadNonce: developmentReloadNonce,
  })
  const sprintDaysOff = useSprintDaysOff({
    adoQueryEngine: sprintEngine,
    team,
    iteration: iterationWindow.current,
    reloadNonce: developmentReloadNonce,
  })
  const sprintAvailability = useMemo(
    () => sprintDaysOff.status === 'ready'
      ? createSprintAvailability(sprintDaysOff.daysOff, getAssignmentMemberRows(members, '').map((row) => row.memberIdentity))
      : undefined,
    [members, sprintDaysOff],
  )
  const { sprintForecast } = useEffortFlowHistory({
    adoQueryEngine: sprintEngine,
    team: historyTeam,
    tagRules,
    workItems: currentSprintItems,
    historyWorkItems: boardItems,
    iterationWindow,
    sprintScope,
    availability: sprintAvailability,
    availabilityLoading: sprintDaysOff.status === 'loading',
  })
  const assignmentOptions = assignmentOptionsByTeam[team.id]
  const sprintRecovery = useSprintRecovery({
    members,
    items: sprintOn ? boardItems : NO_ITEMS,
    workItemAssignees,
    changeHighlightsByItemId,
    changeDetailsByItemId,
    visibility: {
      hideUsersWithNoActivity: assignmentOptions?.hideUsersWithNoActivity === true,
      hideUsersWithOnlyStaleDoneWork: assignmentOptions?.hideUsersWithOnlyStaleDoneWork === true,
    },
    sprint: iterationWindow.current,
    teamIterations,
    tagRules,
    daysOff: sprintDaysOff,
  })

  const triageSettings = triageSettingsByTeam[team.id]
  // Only the options that pick the queue's items reach the loader, keyed by value, so display options do not reload it.
  const triageQueryKey = JSON.stringify(getTriageQueryOptions(triageSettings?.options ?? DEFAULT_TRIAGE_OPTIONS))
  const triageOptions = useMemo(() => JSON.parse(triageQueryKey) as TriageQueryOptions, [triageQueryKey])
  const { triageResult, triageLoading, triageError } = useTriageItems({
    adoQueryEngine: queryEngine,
    selectedTeam: team,
    options: triageOptions,
    enabled: triageOn && !triageSettings?.error,
    reloadNonce: triageReloadNonce,
  })

  const {
    workItemStates: projectWorkItemStates,
    workItemStatesByType: projectWorkItemStatesByType,
    retryWorkItemStates,
  } = useProjectWorkItemStates({ adoQueryEngine: queryEngine, selectedTeam: team })

  const knownTags = useMemo(
    () => normalizeTags([...workItems.flatMap((item) => item.tags ?? []), ...triageResult.items.flatMap((item) => item.tags)]),
    [workItems, triageResult.items],
  )
  const teamEffortSuggestions = assignmentOptions?.effortSuggestions
  const effortSuggestions = useMemo(() => teamEffortSuggestions ?? [...DEFAULT_EFFORT_SUGGESTIONS], [teamEffortSuggestions])
  const parentSuggestions = useMemo<WorkItemLinkSuggestions>(
    () => ({ label: 'Parents in the Triage queue', items: getQueueParentSuggestions(triageResult.items) }),
    [triageResult.items],
  )
  const workItemEditor = useWorkItemEditor({
    engine: queryEngine,
    team,
    statesByType: projectWorkItemStatesByType,
    projectStates: projectWorkItemStates,
    iterations: teamIterations,
    members,
    knownTags,
    effortSuggestions,
    tagRules,
    parentSuggestions,
  })

  const boardLoading = boardOn && (teamIterationsLoading || membersLoading || workItemsLoading || pullRequestBoardItemsLoading || assigneesLoading)
  const { syncedAt, markRefreshRequested } = useTeamDataSyncedAt({
    teamId: boardOn ? team.id : '',
    isLoading: boardLoading,
    failed: Boolean(boardError),
  })

  const refreshTriage = () => {
    if (!queryEngine || !triageOn) return
    queryEngine.clearTriageDataCache(team.id)
    setTriageReloadNonce((current) => current + 1)
  }

  const refreshBoard = (refreshMetadata: boolean) => {
    if (!queryEngine || !boardOn) return
    queryEngine.clearDevelopmentDataCache(team.id)
    if (refreshMetadata) {
      queryEngine.clearTeamMetadataCaches(team)
      setIterationsReloadNonce((current) => current + 1)
    }
    queryEngine.clearWorkItemUpdatesCache(team, [
      ...boardItems.map((item) => item.id),
      ...(sprintScope.status === 'ready' ? sprintScope.removedItems.map((item) => item.id) : []),
    ])
    forceRefreshRef.current = true
    markRefreshRequested()
    setDevelopmentReloadNonce((current) => current + 1)
  }

  /** Reads again what the team's enabled sources use. */
  const refresh = (refreshMetadata: boolean) => {
    if (!queryEngine) return
    if (refreshMetadata) retryWorkItemStates()
    refreshTriage()
    refreshBoard(refreshMetadata)
  }

  return {
    members,
    boardItems,
    workItemAssignees,
    currentIterationName: currentIteration?.name ?? null,
    teamIterations,
    rolledOverItemIds,
    /** The reason the board could not be read, which My pull requests and Sprint actions cannot work without. */
    boardError,
    boardLoading,
    /** When the board last loaded fresh, or null before its first load or while no source reads it. */
    syncedAt,
    sprintForecast,
    sprintRecovery,
    triage: {
      result: triageResult,
      isLoading: triageLoading,
      error: triageError,
      settingsError: triageSettings?.error ?? null,
      options: triageSettings?.options ?? DEFAULT_TRIAGE_OPTIONS,
    },
    workItemEditor,
    refresh,
    refreshBoard,
    refreshTriage,
  }
}
