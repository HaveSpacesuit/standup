import { useMemo, useRef, useState } from 'react'
import { DEFAULT_AZDO_API_VERSION } from '../../../adoAuth'
import { AdoQueryEngine } from '../../../ado/queryEngine'
import type { IterationWindowInfo, ResolvedWorkItemAssignee, TeamIterationOption, TeamMember, WorkItemSummary } from '../../../ado/queryEngine'
import type { TeamProfile } from '../../../appSettings'
import { usePullRequestBoardItems } from './usePullRequestBoardItems'
import { useAdoHistoryHighlights, type CardChangeDetail, type ChangeHighlightState } from './useAdoHistoryHighlights'
import { useEffortFlowHistory, type EffortFlowPoint } from './useEffortFlowHistory'
import { useSprintScopeChanges, type SprintScopeState } from './useSprintScopeChanges'
import { useTeamData } from './useTeamData'
import { useWorkItemAssignees } from './useWorkItemAssignees'
import { useBoardPreferences } from './useBoardPreferences'
import { useTeamManagementUrl } from './useTeamManagementUrl'
import { useVisibleBoardItems } from './useVisibleBoardItems'
import { useQualityAssuranceBuckets } from './useQualityAssuranceBuckets'
import { useBacklogBugs } from './useBacklogBugs'
import { useActiveAppView } from './useAppNavigation'
import { useProjectWorkItemStates } from './useProjectWorkItemStates'
import { useTeamIterations } from './useTeamIterations'
import { useAssignmentQueryFilters } from './useAssignmentQueryFilters'
import { useIterationRolloverFlags } from './useIterationRolloverFlags'
import { useTeamDataSyncedAt } from './useTeamDataSyncedAt'
import { useAutoRefresh } from './useAutoRefresh'
import { DEFAULT_AUTO_REFRESH, type AutoRefreshOptions } from '../utils/autoRefresh'
import { applyTagRulesToItem } from '../utils/boardFilters'
import { normalizeTagRulePattern, type TagRule } from '../../../ado/workItemStatus'
import type { QaOptions } from '../utils/qaOptions'
import { resolveSelectedIterationPaths } from '../utils/qaOptions'
import { resolveQualityAssuranceProjectConfig } from '../utils/qualityAssuranceBuckets'
import { resolveQaTesters } from '../utils/qaTesters'
import type { RankedBacklogBug } from '../utils/backlogValue'
import type { CardHighlightOptions } from '../utils/cardHighlightOptions'
import type { ProjectWorkItemState } from '../../../ado/queryEngine'
import type { AssignmentOptions } from '../utils/assignmentOptions'
import type { SprintDeparture, SprintJourney } from '../utils/sprintJourney'
import type { SprintForecast } from '../utils/sprintForecast'
import { createSprintAvailability, type SprintAvailability } from '../utils/sprintAvailability'
import { getQuickAssignAdvice } from '../utils/quickAssignAdvice'
import { getAssignmentMemberRows } from '../utils/assignmentMembers'
import { useSprintDaysOff, type SprintDaysOffState } from './useSprintDaysOff'
import { useSprintRecovery } from './useSprintRecovery'
import { useSprintRecoveryActions, type SprintRecoveryActions } from './useSprintRecoveryActions'
import type { SprintRecovery } from '../utils/sprintRecoveryInput'
import type { TriageResult } from '../../../ado/types'
import { createDefaultTriageOptions, getTriageQueryOptions, hasTriageRules, type TriageQueryOptions, type TriageSettings } from '../utils/triageOptions'
import { useTriageItems } from './useTriageItems'
import { useTriageSimilarSources, type TriageSimilarSources } from './useTriageSimilarSources'
import { createWorkItemPreviewSource, type WorkItemPreviewSource } from './useWorkItemPreview'
import { useQuickAssign, type QuickAssignController } from './useQuickAssign'
import { useSprintCloseout, type SprintCloseoutController } from './useSprintCloseout'
import { useWorkItemEditor, type WorkItemEditor, type WorkItemLinkSuggestions } from './useWorkItemEditor'
import { getQueueParentSuggestions } from '../utils/workItemLinkEditing'
import { DEFAULT_EFFORT_SUGGESTIONS } from '../utils/assignmentOptions'
import { normalizeTags } from '../../../ado/workItemUpdateApi'
import { useAttentionItems, type AttentionItemsState } from './useAttentionItems'
import { DEFAULT_ATTENTION_TAGS } from '../utils/attentionTags'
import type { ProjectWorkItemTypeInfo } from '../../../ado/workItemTypesApi'

type UseBoardViewModelArgs = {
  pat: string | null
  autoRefresh?: AutoRefreshOptions
  teamProfiles: TeamProfile[]
  qaOptionsByTeam?: Record<string, QaOptions>
  assignmentOptionsByTeam?: Record<string, AssignmentOptions>
  assignmentCardHighlightOptions?: CardHighlightOptions
  triageSettingsByTeam?: Record<string, TriageSettings>
  /** What the Inbox needs while it is the open page. Absent, it needs the board and nothing else. */
  inboxSources?: InboxDataSources
}

/** Which of the data the app loads for other pages the Inbox's turned-on sources read. */
export type InboxDataSources = {
  /** My pull requests or Sprint at risk is on, so the Development board is read. */
  board: boolean
  /** Triage is on, so the triage queue is read. */
  triage: boolean
}

const DEFAULT_INBOX_DATA_SOURCES: InboxDataSources = { board: true, triage: false }

type UseBoardViewModelResult = {
  /** Shared Azure DevOps engine used by all pages for data loading, preview, and edits. */
  queryEngine: AdoQueryEngine | null
  qaAttention: AttentionItemsState
  qaAttentionPreview: WorkItemPreviewSource | null
  projectWorkItemStatesByType: ProjectWorkItemTypeInfo['statesByType']
  qaBoardCoverageLoading: boolean
  qaBoardCoverageError: boolean
  quickAssign: QuickAssignController
  /** Moves a sprint's unfinished work on, and backports work finished early in the next sprint. */
  sprintCloseout: SprintCloseoutController
  /** Edits and reloads single work items in place, in every view. */
  workItemEditor: WorkItemEditor
  selectedTeamId: string
  onTeamChange: (teamId: string) => void
  onRefresh: () => void
  tagRules: TagRule[]
  tagRulesByTeam: Record<string, TagRule[]>
  setTagRules: (value: TagRule[] | ((previous: TagRule[]) => TagRule[])) => void
  setTagRulesForTeam: (teamId: string, rules: TagRule[]) => void
  applyCommittedPreferences: (teamId: string, importedRules: Record<string, TagRule[]>, teamIds: string[]) => void
  quickFilterInput: string
  setQuickFilterInput: (value: string) => void
  selectedMemberFilter: string
  onMemberFilterChange: (memberLabel: string) => void
  memberFilterOptions: string[]
  teamManagementUrl: string
  isTeamDataLoading: boolean
  /** When the selected team's Development data last loaded fresh, or null before its first load. */
  teamDataSyncedAt: number | null
  membersError: string | null
  workItemsError: string | null
  pullRequestBoardItemsError: string | null
  assigneesError: string | null
  assigneesHistoryWarning: string | null
  retryAssigneeHistory: () => void
  members: TeamMember[]
  visibleBoardItems: WorkItemSummary[]
  boardItems: WorkItemSummary[]
  currentIterationName: string | null
  iterationWindow: IterationWindowInfo
  iterationLoading: boolean
  changeHighlightsByItemId: Record<number, ChangeHighlightState>
  changeDetailsByItemId: Record<number, CardChangeDetail>
  effortFlowPoints: EffortFlowPoint[]
  effortFlowLoading: boolean
  sprintForecast: SprintForecast
  /** Days off set on the sprint's capacity page, counted in the forecast; undefined until read or when unreadable. */
  sprintAvailability: SprintAvailability | undefined
  sprintDaysOff: SprintDaysOffState
  /** Who has room and what could get the sprint back on track; null outside an active sprint or while days off load. */
  sprintRecovery: SprintRecovery | null
  /** What the recovery panel does with those ideas: snoozes, assignments, moves and pull request actions. */
  sprintRecoveryActions: SprintRecoveryActions
  /** True when the Development filters narrow the board, which the forecast follows and the recovery plan doesn't. */
  forecastFiltered: boolean
  journeysByItemId: Record<number, SprintJourney>
  /** Sprint-start membership and the items since removed from the sprint. */
  sprintScope: SprintScopeState
  departuresByItemId: Record<number, SprintDeparture>
  rolledOverItemIds: Record<number, boolean>
  workItemAssignees: Record<number, ResolvedWorkItemAssignee>
  qaBuckets: import('../utils/qualityAssuranceBuckets').QualityAssuranceBucket[]
  qaBucketsLoading: boolean
  qaBucketsError: string | null
  qaHistoryWarning: string | null
  qaUpdatesByItemId: Record<number, import('../../../ado/types').WorkItemUpdate[]>
  /** The team's QA testers, chosen in QA options or inferred from QA activity. */
  qaTesters: TeamMember[]
  /** No testers are chosen in QA options, so qaTesters were inferred. */
  qaTestersInferred: boolean
  backlogBugs: RankedBacklogBug[]
  backlogBugsLoading: boolean
  backlogBugsError: string | null
  /** When the backlog last loaded fresh from Azure DevOps. */
  backlogSyncedAt: number | null
  triageResult: TriageResult
  triageLoading: boolean
  triageError: string | null
  triageSyncedAt: number | null
  /** The open and recently closed bugs Triage compares the queue's titles with. */
  triageSimilar: TriageSimilarSources
  /** Where Triage's preview panel loads an item's details from; null without a team. */
  triagePreview: WorkItemPreviewSource | null
  /** Where Backlog's preview panel loads a bug's details from; null without a team. */
  backlogPreview: WorkItemPreviewSource | null
  projectWorkItemStates: ProjectWorkItemState[]
  projectWorkItemTypes: string[]
  selectedAssignmentWorkItemTypes: string[]
  projectWorkItemStatesLoading: boolean
  projectWorkItemStatesError: string | null
  retryProjectWorkItemStates: () => void
  teamIterations: TeamIterationOption[]
  teamIterationsLoading: boolean
  teamIterationsError: string | null
}

const EMPTY_TEAM_PROFILE: TeamProfile = {
  id: '',
  orgName: '',
  projectName: '',
  displayName: '',
  areaPath: '',
  iterationPath: '',
  teamName: '',
  repoName: '',
}
const DEFAULT_TRIAGE_OPTIONS = createDefaultTriageOptions()

export function useBoardViewModel({
  pat,
  autoRefresh = DEFAULT_AUTO_REFRESH,
  teamProfiles,
  qaOptionsByTeam,
  assignmentOptionsByTeam,
  assignmentCardHighlightOptions,
  triageSettingsByTeam,
  inboxSources = DEFAULT_INBOX_DATA_SOURCES,
}: UseBoardViewModelArgs): UseBoardViewModelResult {
  const [developmentReloadNonce, setDevelopmentReloadNonce] = useState(0)
  const [qaReloadNonce, setQaReloadNonce] = useState(0)
  const [backlogReloadNonce, setBacklogReloadNonce] = useState(0)
  const [triageReloadNonce, setTriageReloadNonce] = useState(0)
  const [iterationsReloadNonce, setIterationsReloadNonce] = useState(0)

  const {
    selectedTeamId,
    onTeamChange,
    quickFilterInput,
    setQuickFilterInput,
    selectedMemberFilter,
    onMemberFilterChange,
    tagRules,
    tagRulesByTeam,
    setTagRules,
    setTagRulesForTeam,
    applyCommittedPreferences,
  } = useBoardPreferences(teamProfiles)
  // A rule without a match applies to nothing, so adding one, or picking its action, leaves the board alone. Keyed by
  // value, like the triage options.
  const boardTagRulesKey = JSON.stringify(tagRules.filter((rule) => normalizeTagRulePattern(rule.tag)))
  const boardTagRules = useMemo(() => JSON.parse(boardTagRulesKey) as TagRule[], [boardTagRulesKey])

  const forceRefreshRef = useRef(false)
  const activeView = useActiveAppView()

  const selectedTeam = teamProfiles.find((team) => team.id === selectedTeamId) ?? null
  const effectiveTeam = selectedTeam ?? EMPTY_TEAM_PROFILE
  const hasConfiguredTeam = selectedTeam !== null

  const patConfigured = Boolean(pat)

  const adoQueryEngine = useMemo(() => {
    if (!pat) {
      return null
    }

    return new AdoQueryEngine(pat, DEFAULT_AZDO_API_VERSION)
  }, [pat])
  const dataQueryEngine = hasConfiguredTeam ? adoQueryEngine : null

  const {
    iterations: teamIterations,
    iterationsLoading: teamIterationsLoading,
    iterationsError: teamMetadataIterationsError,
  } = useTeamIterations({
    adoQueryEngine: dataQueryEngine,
    selectedTeam: effectiveTeam,
    reloadNonce: iterationsReloadNonce,
  })
  // The PR inbox loads its own repository data; do not also load the Development board and its histories. The Inbox page
  // does the same until a source that reads the board is on.
  const boardUnused = activeView === 'pull-requests' || (activeView === 'inbox' && !inboxSources.board)
  const scopedQueryEngine = boardUnused || teamIterationsLoading || teamMetadataIterationsError ? null : dataQueryEngine

  const {
    selectedAssignmentIterationPaths,
    useDefaultAssignmentIterationWindow,
    selectedAssignmentWorkItemTypes,
  } = useAssignmentQueryFilters({
    selectedTeamId: effectiveTeam.id,
    teamIterations,
    assignmentOptionsByTeam,
  })

  const {
    members,
    membersLoading,
    membersError,
    workItems,
    updateWorkItem,
    workItemsLoading,
    workItemsError,
    iterationLoading,
    iterationWindowError,
    currentIteration,
    iterationWindow,
  } = useTeamData({
    adoQueryEngine: scopedQueryEngine,
    selectedTeam: effectiveTeam,
    reloadNonce: developmentReloadNonce,
    forceRefreshRef,
    includeWorkItemTypes: selectedAssignmentWorkItemTypes,
    includeIterationPaths: selectedAssignmentIterationPaths,
    useDefaultIterationWindow: useDefaultAssignmentIterationWindow,
  })
  const teamIterationsError = teamMetadataIterationsError ?? iterationWindowError

  const filteredWorkItems = useMemo(
    () => workItems.map((item) => applyTagRulesToItem(item, boardTagRules)).filter((item): item is WorkItemSummary => item !== null),
    [workItems, boardTagRules],
  )

  const { pullRequestBoardItems, pullRequestBoardItemsLoading, pullRequestBoardItemsError } = usePullRequestBoardItems({
    adoQueryEngine: scopedQueryEngine,
    selectedTeam: effectiveTeam,
    currentIteration,
    members,
    membersLoading,
    membersError,
    workItems: filteredWorkItems,
    workItemsLoading,
    workItemsError,
  })

  const boardItems = useMemo(() => {
    // The unlinked-PR query can go stale relative to the work items on the board, so drop any
    // standalone PR card whose PR is already linked to a work item card.
    const linkedPullRequestIds = new Set(
      filteredWorkItems.flatMap((item) => [
        ...(item.linkedPullRequestIds ?? []),
        ...(item.activePullRequests ?? []).map((pullRequest) => pullRequest.id),
      ]),
    )

    const standalonePullRequestItems = pullRequestBoardItems.filter(
      (item) => item.pullRequest === undefined || !linkedPullRequestIds.has(item.pullRequest.id),
    )

    return [...filteredWorkItems, ...standalonePullRequestItems]
  }, [filteredWorkItems, pullRequestBoardItems])

  const {
    workItemAssignees,
    assigneesLoading,
    assigneesError,
    assigneesHistoryWarning,
    retryAssigneeHistory,
  } = useWorkItemAssignees({
    adoQueryEngine: scopedQueryEngine,
    team: effectiveTeam,
    members,
    membersLoading,
    membersError,
    workItems: boardItems,
    workItemsLoading: workItemsLoading || pullRequestBoardItemsLoading,
    workItemsError,
  })

  const sprintFilter = qaOptionsByTeam?.[effectiveTeam.id]?.sprintFilter
  const attentionTags = qaOptionsByTeam?.[effectiveTeam.id]?.attentionTags ?? DEFAULT_ATTENTION_TAGS
  const qaAttention = useAttentionItems({
    engine: dataQueryEngine, team: effectiveTeam, tags: attentionTags,
    enabled: activeView === 'qa-activity', reloadNonce: qaReloadNonce,
  })
  const selectedIterationPaths = useMemo(
    () => (sprintFilter ? resolveSelectedIterationPaths(sprintFilter, teamIterations) : []),
    [sprintFilter, teamIterations],
  )

  const { qaBuckets, qaBucketsLoading, qaBucketsError, qaHistoryWarning, qaUpdatesByItemId } = useQualityAssuranceBuckets({
    adoQueryEngine: scopedQueryEngine,
    selectedTeam: effectiveTeam,
    reloadNonce: qaReloadNonce,
    enabled: activeView === 'qa-activity'
      || (activeView === 'development' && assignmentOptionsByTeam?.[effectiveTeam.id]?.includeQaTestersInStandup === true),
    includeWorkItemTypes: qaOptionsByTeam?.[effectiveTeam.id]?.includeWorkItemTypes,
    includeIterationPaths: selectedIterationPaths,
    lookbackDays: qaOptionsByTeam?.[effectiveTeam.id]?.lookbackDays,
    stateGroupOverrides: qaOptionsByTeam?.[effectiveTeam.id]?.stateGroups,
    tagGroups: qaOptionsByTeam?.[effectiveTeam.id]?.tagGroups,
  })

  const qaTesterNames = qaOptionsByTeam?.[effectiveTeam.id]?.testers
  const qaStateGroupOverrides = qaOptionsByTeam?.[effectiveTeam.id]?.stateGroups
  const { testers: qaTesters, inferred: qaTestersInferred } = useMemo(
    () => resolveQaTesters({
      configuredNames: qaTesterNames ?? [],
      teamMembers: members,
      updatesByItemId: qaUpdatesByItemId,
      stateGroups: resolveQualityAssuranceProjectConfig(effectiveTeam, qaStateGroupOverrides).stateGroups,
    }),
    [effectiveTeam, members, qaStateGroupOverrides, qaTesterNames, qaUpdatesByItemId],
  )

  // The backlog only needs a configured team to load; the team's sprints just label each bug's iteration.
  const { backlogBugs, backlogBugsLoading, backlogBugsError } = useBacklogBugs({
    adoQueryEngine: dataQueryEngine,
    selectedTeam: effectiveTeam,
    iterations: teamIterations,
    reloadNonce: backlogReloadNonce,
    enabled: activeView === 'backlog',
  })

  const triageSettings = triageSettingsByTeam?.[effectiveTeam.id]
  // The Inbox reads the queue only while Triage is on there.
  const triageActive = activeView === 'triage' || (activeView === 'inbox' && inboxSources.triage)
  // Only the options that pick the queue's items reach the loader, keyed by value, so excluded paths that are off and
  // display options such as the age flag do not reload the queue.
  const triageQueryKey = JSON.stringify(getTriageQueryOptions(triageSettings?.options ?? DEFAULT_TRIAGE_OPTIONS))
  const triageOptions = useMemo(() => JSON.parse(triageQueryKey) as TriageQueryOptions, [triageQueryKey])
  const triageScope = JSON.stringify([selectedTeam, triageOptions])
  const { triageResult, triageLoading, triageError } = useTriageItems({
    adoQueryEngine: dataQueryEngine,
    selectedTeam: effectiveTeam,
    options: triageOptions,
    enabled: triageActive && !triageSettings?.error,
    reloadNonce: triageReloadNonce,
  })
  const triageSimilarOptions = triageSettings?.options.similarItems ?? DEFAULT_TRIAGE_OPTIONS.similarItems
  // Waits for a queue to compare: a clear queue needs no bugs loaded.
  const triageSimilar = useTriageSimilarSources({
    adoQueryEngine: dataQueryEngine,
    selectedTeam: effectiveTeam,
    options: triageSimilarOptions,
    enabled: activeView === 'triage' && !triageSettings?.error && triageResult.items.length > 0,
    reloadNonce: triageReloadNonce,
  })
  // A new source on refresh, so the open preview reloads with the queue or the backlog.
  const previewTeamId = selectedTeam?.id
  const previewOrgName = selectedTeam?.orgName
  const previewProjectName = selectedTeam?.projectName
  const triagePreview = useMemo(
    () => dataQueryEngine && previewTeamId && previewOrgName && previewProjectName
      ? createWorkItemPreviewSource(
        dataQueryEngine,
        { id: previewTeamId, orgName: previewOrgName, projectName: previewProjectName },
        `${previewTeamId}:triage:${triageReloadNonce}`,
      )
      : null,
    [dataQueryEngine, previewTeamId, previewOrgName, previewProjectName, triageReloadNonce],
  )
  const backlogPreview = useMemo(
    () => dataQueryEngine && previewTeamId && previewOrgName && previewProjectName
      ? createWorkItemPreviewSource(
        dataQueryEngine,
        { id: previewTeamId, orgName: previewOrgName, projectName: previewProjectName },
        `${previewTeamId}:backlog:${backlogReloadNonce}`,
      )
      : null,
    [dataQueryEngine, previewTeamId, previewOrgName, previewProjectName, backlogReloadNonce],
  )
  const qaAttentionPreview = useMemo(
    () => dataQueryEngine && previewTeamId && previewOrgName && previewProjectName
      ? createWorkItemPreviewSource(dataQueryEngine, { id: previewTeamId, orgName: previewOrgName, projectName: previewProjectName }, `${previewTeamId}:attention:${qaReloadNonce}`)
      : null,
    [dataQueryEngine, previewTeamId, previewOrgName, previewProjectName, qaReloadNonce],
  )
  const quickAssignPreview = useMemo(
    () => dataQueryEngine && previewTeamId && previewOrgName && previewProjectName
      ? createWorkItemPreviewSource(
        dataQueryEngine,
        { id: previewTeamId, orgName: previewOrgName, projectName: previewProjectName },
        `${previewTeamId}:development:${developmentReloadNonce}`,
      )
      : null,
    [dataQueryEngine, previewTeamId, previewOrgName, previewProjectName, developmentReloadNonce],
  )

  const {
    workItemStates: projectWorkItemStates,
    workItemTypes: projectWorkItemTypes,
    workItemStatesByType: projectWorkItemStatesByType,
    workItemStatesLoading: projectWorkItemStatesLoading,
    workItemStatesError: projectWorkItemStatesError,
    retryWorkItemStates: retryProjectWorkItemStates,
  } = useProjectWorkItemStates({
    adoQueryEngine: dataQueryEngine,
    selectedTeam: effectiveTeam,
  })

  const { memberFilterOptions, visibleBoardItems } = useVisibleBoardItems({
    boardItems,
    members,
    quickFilterInput,
    selectedMemberFilter,
    workItemAssignees,
  })

  const historyHighlightTeam = useMemo(
    () => ({
      orgName: effectiveTeam.orgName,
      projectName: effectiveTeam.projectName,
      repoName: effectiveTeam.repoName,
    }),
    [effectiveTeam.orgName, effectiveTeam.projectName, effectiveTeam.repoName],
  )

  const { highlightsByItemId: changeHighlightsByItemId, changeDetailsByItemId } = useAdoHistoryHighlights({
    adoQueryEngine: scopedQueryEngine,
    team: historyHighlightTeam,
    tagRules: boardTagRules,
    workItems: boardItems,
    cardHighlightOptions: assignmentCardHighlightOptions,
  })

  const currentSprintBoardItems = useMemo(
    () =>
      currentIteration
        ? visibleBoardItems.filter((item) => item.sprintName === currentIteration.name)
        : visibleBoardItems,
    [visibleBoardItems, currentIteration],
  )

  const sprintScope = useSprintScopeChanges({
    adoQueryEngine: scopedQueryEngine,
    team: effectiveTeam,
    currentIteration,
    includeWorkItemTypes: selectedAssignmentWorkItemTypes,
    tagRules: boardTagRules,
    members,
    quickFilterInput,
    selectedMemberFilter,
    reloadNonce: developmentReloadNonce,
  })

  const sprintDaysOff = useSprintDaysOff({
    adoQueryEngine: scopedQueryEngine,
    team: effectiveTeam,
    iteration: iterationWindow.current,
    reloadNonce: developmentReloadNonce,
  })
  // Availability is measured across the people whose lanes are shown, so a member filter narrows it.
  const sprintAvailability = useMemo(
    () => sprintDaysOff.status === 'ready'
      ? createSprintAvailability(sprintDaysOff.daysOff, getAssignmentMemberRows(members, selectedMemberFilter).map((row) => row.memberIdentity))
      : undefined,
    [members, selectedMemberFilter, sprintDaysOff],
  )

  const { points: effortFlowPoints, isLoading: effortFlowLoading, journeysByItemId, departuresByItemId, sprintForecast } = useEffortFlowHistory({
    adoQueryEngine: scopedQueryEngine,
    team: historyHighlightTeam,
    tagRules: boardTagRules,
    workItems: currentSprintBoardItems,
    historyWorkItems: visibleBoardItems,
    iterationWindow,
    sprintScope,
    availability: sprintAvailability,
    availabilityLoading: sprintDaysOff.status === 'loading',
  })

  const rolledOverItemIds = useIterationRolloverFlags({
    adoQueryEngine: scopedQueryEngine,
    team: historyHighlightTeam,
    workItems: visibleBoardItems,
    iterationWindow,
    teamIterations,
  })

  const assignmentOptionsForTeam = assignmentOptionsByTeam?.[effectiveTeam.id]
  const sprintRecovery = useSprintRecovery({
    members,
    items: boardItems,
    workItemAssignees,
    changeHighlightsByItemId,
    changeDetailsByItemId,
    visibility: {
      hideUsersWithNoActivity: assignmentOptionsForTeam?.hideUsersWithNoActivity === true,
      hideUsersWithOnlyStaleDoneWork: assignmentOptionsForTeam?.hideUsersWithOnlyStaleDoneWork === true,
    },
    sprint: iterationWindow.current,
    teamIterations,
    tagRules: boardTagRules,
    daysOff: sprintDaysOff,
  })

  const refreshCurrentView = (refreshMetadata: boolean) => {
    if (!selectedTeam || !adoQueryEngine) {
      return
    }

    if (refreshMetadata) retryProjectWorkItemStates()

    if (activeView === 'triage') {
      adoQueryEngine.clearTriageDataCache(selectedTeam.id)
      // Similar items reads the open bugs from the Backlog page's cache, so a refresh reloads them too.
      if (triageSimilarOptions.openBugs) adoQueryEngine.clearBacklogDataCache(selectedTeam.id)
      markTriageRefreshRequested()
      setTriageReloadNonce((current) => current + 1)
      return
    }

    if (activeView === 'qa-activity') {
      adoQueryEngine.clearQualityAssuranceDataCache(selectedTeam.id)
      if (refreshMetadata) {
        adoQueryEngine.clearProjectWorkItemTypesCache(selectedTeam)
        adoQueryEngine.clearTeamIterationsCache(selectedTeam.id)
        setIterationsReloadNonce((current) => current + 1)
      }
      adoQueryEngine.clearWorkItemUpdatesCache(selectedTeam, qaBuckets.flatMap((bucket) => bucket.items.map((item) => item.id)))
      markQaRefreshRequested()
      setQaReloadNonce((current) => current + 1)
      return
    }

    if (activeView === 'backlog') {
      adoQueryEngine.clearBacklogDataCache(selectedTeam.id)
      markBacklogRefreshRequested()
      setBacklogReloadNonce((current) => current + 1)
      return
    }

    if (activeView === 'inbox') {
      if (inboxSources.triage) {
        adoQueryEngine.clearTriageDataCache(selectedTeam.id)
        setTriageReloadNonce((current) => current + 1)
      }
      // Without a board source there is nothing else here to reload.
      if (!inboxSources.board) return
    }

    if (activeView === 'tests' || activeView === 'pipelines' || activeView === 'pull-requests') return

    if (assignmentOptionsByTeam?.[selectedTeam.id]?.includeQaTestersInStandup) {
      adoQueryEngine.clearQualityAssuranceDataCache(selectedTeam.id)
      adoQueryEngine.clearWorkItemUpdatesCache(selectedTeam, qaBuckets.flatMap((bucket) => bucket.items.map((item) => item.id)))
      setQaReloadNonce((current) => current + 1)
    }

    adoQueryEngine.clearDevelopmentDataCache(selectedTeam.id)
    if (refreshMetadata) {
      adoQueryEngine.clearTeamMetadataCaches(selectedTeam)
      setIterationsReloadNonce((current) => current + 1)
    }
    adoQueryEngine.clearWorkItemUpdatesCache(selectedTeam, [
      ...boardItems.map((item) => item.id),
      ...(sprintScope.status === 'ready' ? sprintScope.removedItems.map((item) => item.id) : []),
    ])
    forceRefreshRef.current = true
    markTeamDataRefreshRequested()
    setDevelopmentReloadNonce((current) => current + 1)
  }
  const onRefresh = () => refreshCurrentView(true)
  const quickAssign = useQuickAssign({
    attentionTags,
    previewSource: quickAssignPreview,
    engine: scopedQueryEngine,
    team: effectiveTeam,
    items: boardItems,
    iterations: teamIterations,
    tagRules: boardTagRules,
    scopeKey: JSON.stringify([selectedAssignmentIterationPaths, selectedAssignmentWorkItemTypes, useDefaultAssignmentIterationWindow]),
    // The engine already wrote the assignment into its cached lists, so the board updates in place without a reload.
    onAssigned: updateWorkItem,
    onRefresh: () => refreshCurrentView(false),
    advise: sprintRecovery ? (memberKey) => getQuickAssignAdvice(sprintRecovery, memberKey) : undefined,
  })
  const sprintCloseout = useSprintCloseout({
    engine: scopedQueryEngine,
    team: effectiveTeam,
    iterations: teamIterations,
    statesByType: projectWorkItemStatesByType,
    boardWorkItemTypes: selectedAssignmentWorkItemTypes,
    tagRules: boardTagRules,
    boardItems,
    rolledOverItemIds,
    active: activeView === 'development',
    onFinished: () => refreshCurrentView(false),
  })
  const sprintRecoveryActions = useSprintRecoveryActions({
    engine: scopedQueryEngine,
    team: effectiveTeam,
    recovery: sprintRecovery,
    sprint: iterationWindow.current,
    nextSprint: iterationWindow.next,
    onRefresh: () => refreshCurrentView(false),
  })
  const forecastFiltered = Boolean(quickFilterInput.trim() || selectedMemberFilter)

  const knownTags = useMemo(
    () => normalizeTags([
      ...workItems.flatMap((item) => item.tags ?? []),
      ...backlogBugs.flatMap((bug) => bug.tags ?? []),
      ...triageResult.items.flatMap((item) => item.tags),
      ...qaBuckets.flatMap((bucket) => bucket.items.flatMap((item) => item.tags ?? [])),
      ...qaAttention.items.flatMap((item) => item.tags ?? []),
    ]),
    [workItems, backlogBugs, triageResult.items, qaBuckets, qaAttention.items],
  )
  const teamEffortSuggestions = assignmentOptionsByTeam?.[effectiveTeam.id]?.effortSuggestions
  const effortSuggestions = useMemo(() => teamEffortSuggestions ?? [...DEFAULT_EFFORT_SUGGESTIONS], [teamEffortSuggestions])
  const parentSuggestions = useMemo<WorkItemLinkSuggestions>(
    () => ({ label: 'Parents in the Triage queue', items: getQueueParentSuggestions(triageResult.items) }),
    [triageResult.items],
  )
  const workItemEditor = useWorkItemEditor({
    engine: dataQueryEngine,
    team: effectiveTeam,
    statesByType: projectWorkItemStatesByType,
    projectStates: projectWorkItemStates,
    iterations: teamIterations,
    members,
    knownTags,
    effortSuggestions,
    tagRules: boardTagRules,
    parentSuggestions,
  })

  const teamManagementUrl = useTeamManagementUrl({
    adoQueryEngine: dataQueryEngine,
    patConfigured,
    hasConfiguredTeam,
    selectedTeam: effectiveTeam,
  })

  const isTeamDataLoading = teamIterationsLoading || membersLoading || workItemsLoading || pullRequestBoardItemsLoading || assigneesLoading
  const { syncedAt: teamDataSyncedAt, markRefreshRequested: markTeamDataRefreshRequested } = useTeamDataSyncedAt({
    teamId: boardUnused ? '' : selectedTeam?.id ?? '',
    isLoading: isTeamDataLoading,
    failed: Boolean(teamIterationsError || membersError || workItemsError),
  })
  const { syncedAt: backlogSyncedAt, markRefreshRequested: markBacklogRefreshRequested } = useTeamDataSyncedAt({
    teamId: activeView === 'backlog' ? selectedTeam?.id ?? '' : '',
    isLoading: backlogBugsLoading,
    failed: Boolean(backlogBugsError),
  })
  const { syncedAt: qaSyncedAt, markRefreshRequested: markQaRefreshRequested } = useTeamDataSyncedAt({
    teamId: activeView === 'qa-activity' ? selectedTeam?.id ?? '' : '',
    isLoading: qaBucketsLoading || qaAttention.loading,
    failed: Boolean(teamIterationsError || qaBucketsError || qaAttention.error),
  })
  const { syncedAt: triageSyncedAt, markRefreshRequested: markTriageRefreshRequested } = useTeamDataSyncedAt({
    teamId: activeView === 'triage' && selectedTeam && hasTriageRules(triageOptions) && !triageSettings?.error ? triageScope : '',
    isLoading: triageLoading,
    failed: Boolean(triageError || triageSettings?.error),
  })

  useAutoRefresh({
    options: autoRefresh,
    // A close-out reloads once it finishes; a refresh partway through would show half-moved lanes.
    active: activeView !== 'tests' && activeView !== 'pipelines' && activeView !== 'queries' && activeView !== 'pull-requests' && !(activeView === 'inbox' && !inboxSources.board) && Boolean(pat && selectedTeam) && (activeView !== 'triage' || (hasTriageRules(triageOptions) && !triageSettings?.error)) && !sprintCloseout.running,
    scope: `${activeView}:${activeView === 'triage' ? triageScope : selectedTeamId}`,
    syncedAt: activeView === 'triage' ? triageSyncedAt : activeView === 'backlog' ? backlogSyncedAt : activeView === 'qa-activity' ? qaSyncedAt : teamDataSyncedAt,
    isLoading: activeView === 'triage' ? triageLoading : activeView === 'backlog' ? backlogBugsLoading : activeView === 'qa-activity' ? teamIterationsLoading || qaBucketsLoading || qaAttention.loading : isTeamDataLoading,
    onRefresh: () => refreshCurrentView(false),
  })

  return {
    queryEngine: dataQueryEngine,
    qaAttention,
    qaAttentionPreview,
    projectWorkItemStatesByType,
    qaBoardCoverageLoading: teamIterationsLoading || qaBucketsLoading || workItemsLoading,
    qaBoardCoverageError: Boolean(teamIterationsError || qaBucketsError || qaHistoryWarning || workItemsError),
    quickAssign,
    sprintCloseout,
    workItemEditor,
    selectedTeamId,
    onTeamChange,
    onRefresh,
    tagRules,
    tagRulesByTeam,
    setTagRules,
    setTagRulesForTeam,
    applyCommittedPreferences,
    quickFilterInput,
    setQuickFilterInput,
    selectedMemberFilter,
    onMemberFilterChange,
    memberFilterOptions,
    teamManagementUrl,
    isTeamDataLoading,
    teamDataSyncedAt,
    membersError,
    workItemsError,
    pullRequestBoardItemsError,
    assigneesError,
    assigneesHistoryWarning,
    retryAssigneeHistory,
    members,
    visibleBoardItems,
    boardItems,
    currentIterationName: currentIteration?.name ?? null,
    iterationWindow,
    iterationLoading,
    changeHighlightsByItemId,
    changeDetailsByItemId,
    effortFlowPoints,
    effortFlowLoading,
    sprintForecast,
    sprintAvailability,
    sprintDaysOff,
    sprintRecovery,
    sprintRecoveryActions,
    forecastFiltered,
    journeysByItemId,
    sprintScope,
    departuresByItemId,
    rolledOverItemIds,
    workItemAssignees,
    qaBuckets,
    qaBucketsLoading,
    qaBucketsError,
    qaHistoryWarning,
    qaUpdatesByItemId,
    qaTesters,
    qaTestersInferred,
    backlogBugs,
    backlogBugsLoading,
    backlogBugsError,
    backlogSyncedAt,
    triageResult,
    triageLoading,
    triageError,
    triageSyncedAt,
    triageSimilar,
    triagePreview,
    backlogPreview,
    projectWorkItemStates,
    projectWorkItemTypes,
    selectedAssignmentWorkItemTypes,
    projectWorkItemStatesLoading,
    projectWorkItemStatesError,
    retryProjectWorkItemStates,
    teamIterations,
    teamIterationsLoading,
    teamIterationsError,
  }
}
