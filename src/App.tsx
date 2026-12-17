import { useMemo, useRef } from 'react'
import { Box } from '@mui/material'
import { AppNavigationRail } from './features/standup/components/AppNavigationRail'
import { PatEntryDialog } from './features/standup/components/PatEntryDialog'
import { StandupContent } from './features/standup/components/StandupContent'
import { WorkItemEditingProvider } from './features/standup/components/WorkItemEditing'
import { useAppNavigation } from './features/standup/hooks/useAppNavigation'
import { useBacklogPageModel } from './features/standup/hooks/useBacklogPageModel'
import { useBoardViewModel } from './features/standup/hooks/useBoardViewModel'
import { useInboxPreferences } from './features/standup/hooks/useInboxPreferences'
import { useQualityAssurancePageModel } from './features/standup/hooks/useQualityAssurancePageModel'
import { useStandupAppState } from './features/standup/hooks/useStandupAppState'
import type { GlobalSettingsDraft } from './features/standup/hooks/useStandupAppState'
import { useTeamDataTransferActions } from './features/standup/hooks/useTeamDataTransferActions'
import { buildPatCreationUrl, resolvePatOrganization } from './appSettings'
import type { AssignmentOptions } from './features/standup/utils/assignmentOptions'
import { createDefaultBacklogOptions } from './features/standup/utils/backlogOptions'
import { DEFAULT_CARD_HIGHLIGHT_OPTIONS, type CardHighlightOptions } from './features/standup/utils/cardHighlightOptions'
import { getEnabledInboxSources, inboxNeedsBoard } from './features/standup/utils/inboxPreferences'
import type { QaOptions } from './features/standup/utils/qaOptions'
import { createDefaultAssignmentOptions, createDefaultQaOptions } from './features/standup/utils/standupOptionDefaults'
import { createDefaultTriageOptions } from './features/standup/utils/triageOptions'

type AppProps = {
  colorScheme: 'light' | 'dark'
  onToggleColorScheme: () => void
}

function App({ colorScheme, onToggleColorScheme }: AppProps) {
  const quickFilterInputRef = useRef<HTMLInputElement | null>(null)
  const assignmentsQuickFilterInputRef = useRef<HTMLInputElement | null>(null)
  const qualityAssuranceQuickFilterInputRef = useRef<HTMLInputElement | null>(null)
  const backlogQuickFilterInputRef = useRef<HTMLInputElement | null>(null)
  const triageQuickFilterInputRef = useRef<HTMLInputElement | null>(null)
  const inboxQuickFilterInputRef = useRef<HTMLInputElement | null>(null)
  const queriesQuickFilterInputRef = useRef<HTMLInputElement | null>(null)
  const pullRequestsQuickFilterInputRef = useRef<HTMLInputElement | null>(null)
  const pipelinesQuickFilterInputRef = useRef<HTMLInputElement | null>(null)
  const {
    teamProfiles,
    teamProfilesUnreadable,
    qaOptionsUnreadableByTeam,
    storedPatState,
    patConfigured,
    qaOptionsByTeam,
    qaCardHighlightOptionsByTeam,
    assignmentCardHighlightOptions,
    assignmentOptionsByTeam,
    backlogOptionsByTeam,
    triageSettingsByTeam,
    setTriageOptionsForTeam,
    rememberLastView,
    startOnInbox,
    setStartOnInboxPersisted,
    autoRefresh,
    autoRefreshError,
    saveGlobalSettings,
    replaceTeamProfiles,
    handlePatSave,
    setQaOptionsForTeam,
    setQaCardHighlightOptionsPersisted,
    setAssignmentCardHighlightOptionsPersisted,
    setAssignmentOptionsForTeam,
    setBacklogOptionsForTeam,
  } = useStandupAppState()

  const { preferences: inboxPreferences, update: updateInboxPreferences, reset: resetInboxPreferences } = useInboxPreferences()
  const enabledInboxSources = useMemo(() => getEnabledInboxSources(inboxPreferences), [inboxPreferences])
  const inboxSources = useMemo(
    () => ({ board: inboxNeedsBoard(enabledInboxSources), triage: enabledInboxSources.includes('triage') }),
    [enabledInboxSources],
  )

  const {
    queryEngine,
    qaAttention,
    qaAttentionPreview,
    projectWorkItemStatesByType,
    qaBoardCoverageLoading,
    qaBoardCoverageError,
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
    quickAssign,
    sprintCloseout,
    workItemEditor,
    currentIterationName,
    iterationWindow,
    iterationLoading,
    changeHighlightsByItemId,
    changeDetailsByItemId,
    effortFlowPoints,
    effortFlowLoading,
    sprintForecast,
    sprintRecovery,
    sprintRecoveryActions,
    forecastFiltered,
    journeysByItemId,
    sprintScope,
    departuresByItemId,
    rolledOverItemIds,
    workItemAssignees,
    boardItems,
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
  } = useBoardViewModel({
    pat: storedPatState?.pat ?? null,
    autoRefresh,
    teamProfiles,
    qaOptionsByTeam,
    assignmentOptionsByTeam,
    assignmentCardHighlightOptions,
    triageSettingsByTeam,
    inboxSources,
  })

  const qaOptions = qaOptionsByTeam[selectedTeamId] ?? createDefaultQaOptions()
  const qaCardHighlightOptions = qaCardHighlightOptionsByTeam[selectedTeamId] ?? DEFAULT_CARD_HIGHLIGHT_OPTIONS
  const assignmentOptions = assignmentOptionsByTeam[selectedTeamId] ?? createDefaultAssignmentOptions()
  const backlogOptions = backlogOptionsByTeam[selectedTeamId] ?? createDefaultBacklogOptions()
  const patCreationUrl = buildPatCreationUrl(resolvePatOrganization(teamProfiles))
  const selectedProfile = teamProfiles.find((team) => team.id === selectedTeamId)
  const pipelinesPageProps = {
    pat: storedPatState?.pat ?? null,
    autoRefresh,
    defaultOrg: selectedProfile?.orgName ?? '',
    rememberLastView,
    defaultProject: selectedProfile?.projectName ?? '',
  }

  const handleQaOptionsChange = (next: QaOptions) => {
    setQaOptionsForTeam(selectedTeamId, next)
  }

  const handleQaCardHighlightOptionsChange = (next: CardHighlightOptions) => {
    setQaCardHighlightOptionsPersisted(selectedTeamId, next)
  }

  const handleAssignmentCardHighlightOptionsChange = (next: CardHighlightOptions) => {
    setAssignmentCardHighlightOptionsPersisted(next)
  }

  const handleAssignmentOptionsChange = (next: (current: AssignmentOptions) => AssignmentOptions) => {
    setAssignmentOptionsForTeam(selectedTeamId, next)
  }

  const { handleExportTeamData } = useTeamDataTransferActions({
    teamProfiles,
    qaOptionsByTeam,
    assignmentOptionsByTeam,
    backlogOptionsByTeam,
    triageSettingsByTeam,
    setTriageOptionsForTeam,
    tagRulesByTeam,
    replaceTeamProfiles,
    setAssignmentOptionsForTeam,
    setQaOptionsForTeam,
    setBacklogOptionsForTeam,
    setTagRulesForTeam,
    onTeamChange,
  })

  const handleSaveSettings = (draft: GlobalSettingsDraft) => {
    const committed = saveGlobalSettings(draft)
    if (committed.selectedTeamId !== selectedTeamId || draft.imports.length || draft.teamProfiles.length !== teamProfiles.length) {
      applyCommittedPreferences(committed.selectedTeamId, committed.importedTagRules, draft.teamProfiles.map((team) => team.id))
    }
    if (draft.colorScheme !== undefined && draft.colorScheme !== colorScheme) onToggleColorScheme()
  }

  const {
    quickFilterInput: qualityAssuranceQuickFilterInput,
    onQuickFilterInputChange: onQualityAssuranceQuickFilterInputChange,
    onQuickFilterClear: onQualityAssuranceQuickFilterClear,
    filteredBuckets: filteredQaBuckets,
    filteredBoardItems: filteredQaBoardItems,
  } = useQualityAssurancePageModel({ buckets: qaBuckets, boardItems, qaOptions })

  const {
    quickFilterInput: backlogQuickFilterInput,
    onQuickFilterInputChange: onBacklogQuickFilterInputChange,
    onQuickFilterClear: onBacklogQuickFilterClear,
    filteredBugs: filteredBacklogBugs,
  } = useBacklogPageModel({ bugs: backlogBugs })

  const { activeView } = useAppNavigation({
    patConfigured,
    teamDisplayName: selectedProfile?.displayName,
    memberFilterOptions,
    selectedMemberFilter,
    onMemberFilterChange,
    quickFilterInputRefs: {
      inbox: inboxQuickFilterInputRef,
      assignments: assignmentsQuickFilterInputRef,
      development: quickFilterInputRef,
      'qa-activity': qualityAssuranceQuickFilterInputRef,
      backlog: backlogQuickFilterInputRef,
      triage: triageQuickFilterInputRef,
      queries: queriesQuickFilterInputRef,
      'pull-requests': pullRequestsQuickFilterInputRef,
      pipelines: pipelinesQuickFilterInputRef,
    },
  })

  return (
    <Box sx={{ height: '100dvh', display: 'flex', overflow: 'hidden', bgcolor: 'background.paper' }}>
      <PatEntryDialog open={!patConfigured} onPatSave={handlePatSave} patCreationUrl={patCreationUrl} />

      <AppNavigationRail
        activeView={activeView}
        colorScheme={colorScheme}
        rememberLastView={rememberLastView}
        startOnInbox={startOnInbox}
        autoRefresh={autoRefresh}
        autoRefreshError={autoRefreshError}
        patConfigured={patConfigured}
        patValue={storedPatState?.pat ?? ''}
        onExportTeamData={handleExportTeamData}
        selectedTeamId={selectedTeamId}
        teamProfiles={teamProfiles}
        onSaveSettings={handleSaveSettings}
        patCreationUrl={patCreationUrl}
      />

      <WorkItemEditingProvider editor={workItemEditor}>
      <StandupContent
        activeView={activeView}
        teamProfilesUnreadable={teamProfilesUnreadable}
        pipelinesPageProps={{ ...pipelinesPageProps, quickFilterInputRef: pipelinesQuickFilterInputRef }}
        testsPageProps={{ ...pipelinesPageProps, teamIterations }}
        inboxPageProps={{
          patConfigured,
          queryEngine,
          autoRefresh,
          quickFilterInputRef: inboxQuickFilterInputRef,
          teamOptions: teamProfiles,
          selectedTeamId,
          onTeamChange,
          teamManagementUrl,
          onRefresh,
          isTeamDataLoading,
          teamDataSyncedAt,
          members,
          membersError,
          workItems: boardItems,
          workItemsError,
          workItemAssignees,
          currentIterationName,
          teamIterations,
          teamIterationsError,
          rolledOverItemIds,
          preferences: inboxPreferences,
          onPreferencesChange: updateInboxPreferences,
          onResetPreferences: resetInboxPreferences,
          startOnInbox,
          onStartOnInboxChange: setStartOnInboxPersisted,
          triage: {
            result: triageResult,
            isLoading: triageLoading,
            error: triageError,
            settingsError: triageSettingsByTeam[selectedTeamId]?.error ?? null,
            options: triageSettingsByTeam[selectedTeamId]?.options ?? createDefaultTriageOptions(),
          },
          sprintForecast,
          sprintRecovery,
          pat: storedPatState?.pat ?? null,
        }}
        myAssignmentsPageProps={{
          patConfigured,
          queryEngine,
          rememberLastView,
          quickFilterInputRef: assignmentsQuickFilterInputRef,
          teamOptions: teamProfiles,
          selectedTeamId,
          onTeamChange,
          teamManagementUrl,
          onRefresh,
          isTeamDataLoading,
          teamDataSyncedAt,
          members,
          membersError,
          workItems: boardItems,
          workItemsError,
          workItemAssignees,
          assigneesError,
          retryAssigneeHistory,
          changeDetailsByItemId,
          pullRequestBoardItemsError,
          currentIterationName,
          iterationWindow,
          teamIterations,
          teamIterationsError,
          rolledOverItemIds,
        }}
        teamAssignmentsPageProps={{
          queryEngine,
          patConfigured,
          colorScheme,
          quickFilterInput,
          onQuickFilterInputChange: setQuickFilterInput,
          onQuickFilterClear: () => setQuickFilterInput(''),
          quickFilterInputRef,
          selectedMemberFilter,
          memberFilterOptions,
          onMemberFilterChange,
          teamOptions: teamProfiles,
          selectedTeamId,
          onTeamChange,
          teamManagementUrl,
          onRefresh,
          isTeamDataLoading,
          teamDataSyncedAt,
          membersError,
          workItemsError,
          pullRequestBoardItemsError,
          assigneesError,
          assigneesHistoryWarning,
          retryAssigneeHistory,
          members,
          workItems: visibleBoardItems,
          quickAssign,
          sprintCloseout,
          currentIterationName,
          changeHighlightsByItemId,
          changeDetailsByItemId,
          effortFlowPoints,
          effortFlowLoading,
          sprintForecast,
          sprintRecovery,
          sprintRecoveryActions,
          forecastFiltered,
          workItemAssignees,
          iterationWindow,
          iterationLoading,
          tagRules,
          onTagRulesChange: (nextRules) => setTagRules(nextRules),
          cardHighlightOptions: assignmentCardHighlightOptions,
          onCardHighlightOptionsChange: handleAssignmentCardHighlightOptionsChange,
          projectWorkItemTypes,
          projectWorkItemTypesLoading: projectWorkItemStatesLoading,
          projectWorkItemStatesError,
          retryProjectWorkItemStates,
          includeWorkItemTypes: selectedAssignmentWorkItemTypes,
          onIncludeWorkItemTypesChange: (next) => handleAssignmentOptionsChange((current) => ({ ...current, includeWorkItemTypes: next })),
          sprintFilter: assignmentOptions.sprintFilter,
          onSprintFilterChange: (next) => handleAssignmentOptionsChange((current) => ({ ...current, sprintFilter: next })),
          hideUsersWithNoActivity: assignmentOptions.hideUsersWithNoActivity,
          onHideUsersWithNoActivityChange: (next) => handleAssignmentOptionsChange((current) => ({ ...current, hideUsersWithNoActivity: next })),
          hideUsersWithOnlyStaleDoneWork: assignmentOptions.hideUsersWithOnlyStaleDoneWork,
          onHideUsersWithOnlyStaleDoneWorkChange: (next) => handleAssignmentOptionsChange((current) => ({ ...current, hideUsersWithOnlyStaleDoneWork: next })),
          compactCards: assignmentOptions.compactCards,
          onCompactCardsChange: (next) => handleAssignmentOptionsChange((current) => ({ ...current, compactCards: next })),
          includeQaTestersInStandup: assignmentOptions.includeQaTestersInStandup,
          onIncludeQaTestersInStandupChange: (next) => handleAssignmentOptionsChange((current) => ({ ...current, includeQaTestersInStandup: next })),
          effortSuggestions: assignmentOptions.effortSuggestions,
          onEffortSuggestionsChange: (next) => handleAssignmentOptionsChange((current) => ({ ...current, effortSuggestions: next })),
          qaBuckets,
          qaTesters,
          qaBucketsLoading,
          qaBucketsError,
          teamIterations,
          teamIterationsLoading,
          teamIterationsError,
          journeysByItemId,
          sprintScope,
          departuresByItemId,
          rolledOverItemIds,
          rememberLastView,
        }}
        qualityAssurancePageProps={{
          attention: qaAttention,
          attentionPreview: qaAttentionPreview,
          projectWorkItemStatesByType,
          boardCoverageUnavailable: qaBoardCoverageLoading || qaBoardCoverageError,
          patConfigured,
          teamOptions: teamProfiles,
          selectedTeamId,
          onTeamChange,
          teamManagementUrl,
          quickFilterInput: qualityAssuranceQuickFilterInput,
          onQuickFilterInputChange: onQualityAssuranceQuickFilterInputChange,
          onQuickFilterClear: onQualityAssuranceQuickFilterClear,
          quickFilterInputRef: qualityAssuranceQuickFilterInputRef,
          buckets: filteredQaBuckets,
          updatesByItemId: qaUpdatesByItemId,
          boardItems: filteredQaBoardItems,
          currentIterationName,
          teamMembers: members,
          testers: qaTesters,
          testersInferred: qaTestersInferred,
          compactCards: assignmentOptions.compactCards,
          lookbackDays: qaOptions.lookbackDays,
          onRefresh,
          isLoading: qaBucketsLoading,
          newItemsError: qaBucketsError,
          historyWarning: qaHistoryWarning,
          qaOptions,
          qaOptionsUnreadable: qaOptionsUnreadableByTeam[selectedTeamId],
          onQaOptionsChange: handleQaOptionsChange,
          cardHighlightOptions: qaCardHighlightOptions,
          onCardHighlightOptionsChange: handleQaCardHighlightOptionsChange,
          projectWorkItemStates,
          projectWorkItemTypes,
          projectWorkItemStatesLoading,
          projectWorkItemStatesError,
          retryProjectWorkItemStates,
          teamIterations,
          teamIterationsLoading,
          teamIterationsError,
          rememberLastView,
        }}
        triagePageProps={{
          patConfigured,
          teamOptions: teamProfiles,
          selectedTeamId,
          onTeamChange,
          teamManagementUrl,
          result: triageResult,
          isLoading: triageLoading,
          error: triageError,
          syncedAt: triageSyncedAt,
          similar: triageSimilar,
          onRefresh,
          options: triageSettingsByTeam[selectedTeamId]?.options ?? createDefaultTriageOptions(),
          settingsError: triageSettingsByTeam[selectedTeamId]?.error ?? null,
          onOptionsChange: (next) => setTriageOptionsForTeam(selectedTeamId, next),
          quickFilterInputRef: triageQuickFilterInputRef,
          iterations: teamIterations,
          iterationsLoading: teamIterationsLoading,
          iterationsError: teamIterationsError,
          rememberLastView,
          preview: triagePreview,
        }}
        queriesPageProps={{
          patConfigured,
          autoRefresh,
          queryEngine,
          teamOptions: teamProfiles,
          selectedTeamId,
          onTeamChange,
          teamManagementUrl,
          quickFilterInputRef: queriesQuickFilterInputRef,
          rememberLastView,
        }}
        pullRequestsPageProps={{
          rememberLastView,
          patConfigured,
          autoRefresh,
          queryEngine,
          teamOptions: teamProfiles,
          selectedTeamId,
          onTeamChange,
          teamManagementUrl,
          quickFilterInputRef: pullRequestsQuickFilterInputRef,
        }}
        backlogPageProps={{
          patConfigured,
          teamOptions: teamProfiles,
          selectedTeamId,
          onTeamChange,
          teamManagementUrl,
          quickFilterInput: backlogQuickFilterInput,
          onQuickFilterInputChange: onBacklogQuickFilterInputChange,
          onQuickFilterClear: onBacklogQuickFilterClear,
          quickFilterInputRef: backlogQuickFilterInputRef,
          onRefresh,
          bugs: filteredBacklogBugs,
          allBugs: backlogBugs,
          totalBugCount: backlogBugs.length,
          teamIterations,
          isLoading: backlogBugsLoading,
          error: backlogBugsError,
          syncedAt: backlogSyncedAt,
          compactRows: assignmentOptions.compactCards,
          onCompactRowsChange: (next) => handleAssignmentOptionsChange((current) => ({ ...current, compactCards: next })),
          backlogOptions,
          onBacklogOptionsChange: (next) => setBacklogOptionsForTeam(selectedTeamId, next),
          rememberLastView,
          preview: backlogPreview,
        }}
      />
      </WorkItemEditingProvider>
    </Box>
  )
}

export default App
