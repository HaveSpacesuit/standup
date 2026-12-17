import { useCallback, useMemo, useState, type RefObject } from 'react'
import { Alert, Box, Button, CircularProgress, IconButton, Snackbar, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgCloudSync from '@stratakit/icons/cloud-sync.svg'
import svgGrid from '@stratakit/icons/grid.svg'
import svgInbox from '@stratakit/icons/inbox.svg'
import svgList from '@stratakit/icons/list.svg'
import svgSettings from '@stratakit/icons/settings.svg'
import { AdoHttpClient } from '../../../ado/httpClient'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { TeamIterationOption, TeamMember, TriageResult, WorkItemSummary } from '../../../ado/types'
import type { AutoRefreshOptions } from '../utils/autoRefresh'
import { InboxCustomizeDialog } from '../components/InboxCustomizeDialog'
import { InboxPullRequestRow } from '../components/InboxPullRequestRow'
import { InboxPipelineRow, InboxQueryRow, InboxSprintRow, InboxTestRow, InboxTriageRow } from '../components/InboxSourceRows'
import { InboxIntroPanel, InboxMoreSourcesPanel } from '../components/InboxPanels'
import { InboxSection, type InboxHideAction } from '../components/InboxSection'
import { InboxWorkItemRow } from '../components/InboxWorkItemRow'
import { PageToolbar } from '../components/PageToolbar'
import { PatMissingNotice } from '../components/PatMissingNotice'
import { QuickFilterField } from '../components/QuickFilterField'
import { SyncStatus } from '../components/SyncStatus'
import { TeamConfigurationEmptyState } from '../components/TeamConfigurationEmptyState'
import { TeamToolbarControls, type TeamOption } from '../components/TeamToolbarControls'
import { useAssignmentPullRequests } from '../hooks/useAssignmentPullRequests'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { useInboxHidden } from '../hooks/useInboxPreferences'
import { usePipelineRuns } from '../hooks/usePipelineRuns'
import { usePullRequestReviewWaits } from '../hooks/usePullRequestReviewWaits'
import { useSavedQueryInbox } from '../hooks/useSavedQueryInbox'
import { useTestHealthInbox } from '../hooks/useTestHealthInbox'
import { countDraftPullRequests, groupPullRequestsByWorkItem } from '../utils/assignmentPullRequests'
import {
  filterInboxEntries,
  getFailedPipelineEntries,
  getMyPullRequestEntries,
  getQueryEntries,
  getSprintEntries,
  getTestAlertEntries,
  getToReviewEntries,
  getTriageEntries,
  isPullRequestEntry,
  isWorkItemEntry,
  type InboxEntry,
} from '../utils/inboxEntries'
import {
  getEnabledInboxSources,
  hideInboxItem,
  INBOX_LAYOUTS,
  INBOX_SOURCE_IDS,
  inboxNeedsBoard,
  restoreInboxItem,
  setInboxSourceEnabled,
  snoozeUntil,
  type InboxLayout,
  type InboxPreferences,
  type InboxSourceId,
} from '../utils/inboxPreferences'
import { getAssignmentRows, resolveViewer, type WorkItemAssignees } from '../utils/myAssignments'
import type { SprintForecast } from '../utils/sprintForecast'
import type { SprintRecovery } from '../utils/sprintRecoveryInput'
import { loadSprintSnoozes } from '../utils/sprintRecoverySnooze'
import { loadRunWatches, type TestPipeline } from '../utils/testPipelines'
import { hasTriageRules, type TriageOptions } from '../utils/triageOptions'
import { peekTriageVisit } from '../utils/triageVisits'

const LAYOUT_OPTIONS: Record<InboxLayout, { label: string; icon: string }> = {
  stacked: { label: 'Stacked', icon: svgList },
  cards: { label: 'Cards', icon: svgGrid },
}

const HIDE_MESSAGES: Record<InboxHideAction, string> = {
  dismiss: 'Dismissed',
  'snooze-day': 'Snoozed until tomorrow',
  'snooze-week': 'Snoozed for a week',
}

export type InboxPageProps = {
  patConfigured: boolean
  queryEngine: AdoQueryEngine | null
  autoRefresh: AutoRefreshOptions
  quickFilterInputRef: RefObject<HTMLInputElement | null>
  teamOptions: TeamOption[]
  selectedTeamId: string
  onTeamChange: (value: string) => void
  teamManagementUrl: string
  onRefresh: () => void
  isTeamDataLoading: boolean
  teamDataSyncedAt?: number | null
  members: TeamMember[]
  membersError: string | null
  /** The board's items, which My pull requests narrows to the signed-in user's. */
  workItems: WorkItemSummary[]
  workItemsError: string | null
  workItemAssignees: WorkItemAssignees
  currentIterationName: string | null
  teamIterations: TeamIterationOption[]
  teamIterationsError: string | null
  rolledOverItemIds: Record<number, boolean>
  preferences: InboxPreferences
  onPreferencesChange: (update: (current: InboxPreferences) => InboxPreferences) => void
  onResetPreferences: () => void
  /** The same setting as Settings > Display: open on the Inbox whatever page was last used. */
  startOnInbox: boolean
  onStartOnInboxChange: (value: boolean) => void
  /** The triage queue, which the app reads for this page only while Triage is on. */
  triage: {
    result: TriageResult
    isLoading: boolean
    error: string | null
    settingsError: string | null
    options: TriageOptions
  }
  /** The current sprint's forecast and recovery ideas, from the board. */
  sprintForecast: SprintForecast
  sprintRecovery: SprintRecovery | null
  /** Reads the runs of the pipelines Pipelines watches. */
  pat: string | null
}

type Toast = { keys: string[]; message: string }

function readPipelineWatches(): { watches: TestPipeline[]; error: string | null } {
  try {
    return { watches: loadRunWatches(), error: null }
  } catch (cause) {
    return { watches: [], error: cause instanceof Error ? cause.message : String(cause) }
  }
}

export function InboxPage({
  patConfigured,
  queryEngine,
  autoRefresh,
  quickFilterInputRef,
  teamOptions,
  selectedTeamId,
  onTeamChange,
  teamManagementUrl,
  onRefresh,
  isTeamDataLoading,
  teamDataSyncedAt = null,
  members,
  membersError,
  workItems,
  workItemsError,
  workItemAssignees,
  currentIterationName,
  teamIterations,
  teamIterationsError,
  rolledOverItemIds,
  preferences,
  onPreferencesChange,
  onResetPreferences,
  startOnInbox,
  onStartOnInboxChange,
  triage,
  sprintForecast,
  sprintRecovery,
  pat,
}: InboxPageProps) {
  const team = teamOptions.find((option) => option.id === selectedTeamId)
  const [filter, setFilter] = useState('')
  const [customizeOpen, setCustomizeOpen] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const { hidden, update: updateHidden } = useInboxHidden()

  const enabledSources = useMemo(() => getEnabledInboxSources(preferences), [preferences])
  const isOn = (id: InboxSourceId) => enabledSources.includes(id)
  const myPrsOn = isOn('my-prs')
  const boardOn = inboxNeedsBoard(enabledSources)
  const canLoad = patConfigured && Boolean(queryEngine && team)

  // My pull requests reads the Development board, which the app loads for this page only while a source needs it.
  const currentUser = useCurrentUser(canLoad && myPrsOn ? queryEngine : null, { orgName: team?.orgName ?? '' })
  const viewer = useMemo(
    () => (currentUser.status === 'ready' ? resolveViewer(currentUser.user, members) : null),
    [currentUser, members],
  )
  const boardError = teamIterationsError ?? membersError ?? workItemsError
  const boardRows = useMemo(
    () => (viewer && myPrsOn && !boardError
      ? getAssignmentRows(workItems, viewer, { currentIterationName, teamIterations, rolledOverItemIds, doneWindow: 'sprint', workItemAssignees })
      : []),
    [viewer, myPrsOn, boardError, workItems, currentIterationName, teamIterations, rolledOverItemIds, workItemAssignees],
  )

  // With the board off, nothing else refreshes the pull request inbox, so the page counts its own reads.
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [pipelineNonce, setPipelineNonce] = useState(0)
  const [queryNonce, setQueryNonce] = useState(0)
  const [testNonce, setTestNonce] = useState(0)
  const refreshBoard = useCallback(() => {
    onRefresh()
    if (!boardOn) setRefreshNonce((current) => current + 1)
  }, [boardOn, onRefresh])
  const refresh = useCallback(() => {
    refreshBoard()
    setPipelineNonce((current) => current + 1)
    setQueryNonce((current) => current + 1)
    setTestNonce((current) => current + 1)
  }, [refreshBoard])
  const pullRequestInbox = useAssignmentPullRequests({
    queryEngine: canLoad ? queryEngine : null,
    team,
    enabled: canLoad && (myPrsOn || isOn('to-review')),
    reloadKey: boardOn ? teamDataSyncedAt : null,
    onBoardRefresh: refreshBoard,
    refreshNonce,
  })

  // The runs of the pipelines Pipelines watches; the watch list is read as the page opens.
  const pipelinesOn = isOn('pipelines')
  const pipelineWatches = useMemo(() => (pipelinesOn ? readPipelineWatches() : { watches: [], error: null }), [pipelinesOn])
  const pipelineClient = useMemo(() => (pat ? new AdoHttpClient(pat) : null), [pat])
  const pipelineRuns = usePipelineRuns(
    canLoad && pipelinesOn ? pipelineClient : null,
    pipelineWatches.watches,
    { nonce: pipelineNonce, showCalendarLoading: false },
    pipelinesOn,
  )
  const refreshPipelines = useCallback(() => setPipelineNonce((current) => current + 1), [])
  useAutoRefresh({
    options: autoRefresh,
    active: canLoad && pipelinesOn,
    scope: `inbox-pipelines:${pipelineRuns.sourceKey}`,
    syncedAt: pipelineRuns.checkedAt,
    isLoading: pipelineRuns.loading,
    onRefresh: refreshPipelines,
  })

  // The pinned queries are read only while Queries is on, and every read of one records the visit that defines "new".
  const queriesOn = isOn('queries')
  const savedQueries = useSavedQueryInbox({
    adoQueryEngine: canLoad ? queryEngine : null,
    team,
    enabled: queriesOn,
    reloadNonce: queryNonce,
  })
  useAutoRefresh({
    options: autoRefresh,
    active: canLoad && queriesOn,
    scope: `inbox-queries:${selectedTeamId}`,
    syncedAt: savedQueries.checkedAt,
    isLoading: savedQueries.loading,
    onRefresh: () => setQueryNonce((current) => current + 1),
  })

  // The pipelines on Tests are read only while Test alerts is on; each is measured against its own usual results.
  const testsOn = isOn('tests')
  const testHealth = useTestHealthInbox({ client: canLoad ? pipelineClient : null, enabled: testsOn, reloadNonce: testNonce })
  useAutoRefresh({
    options: autoRefresh,
    active: canLoad && testsOn,
    scope: `inbox-tests:${selectedTeamId}`,
    syncedAt: testHealth.checkedAt,
    isLoading: testHealth.loading,
    onRefresh: () => setTestNonce((current) => current + 1),
  })

  const syncedAt = boardOn ? teamDataSyncedAt : pullRequestInbox.syncedAt
  const triageOn = isOn('triage')
  const loading = (boardOn ? isTeamDataLoading || pullRequestInbox.reading : pullRequestInbox.reading)
    || (triageOn && triage.isLoading)
    || pipelineRuns.loading
    || savedQueries.loading
    || testHealth.loading
  const scope = `inbox:${selectedTeamId}`
  useAutoRefresh({
    options: autoRefresh,
    active: !boardOn && canLoad && pullRequestInbox.syncedAt !== null,
    scope,
    syncedAt: pullRequestInbox.syncedAt,
    isLoading: pullRequestInbox.reading,
    onRefresh: () => setRefreshNonce((current) => current + 1),
  })

  const { items: pullRequests, onReviewWait } = usePullRequestReviewWaits(pullRequestInbox.pullRequests, pullRequestInbox.currentUserId)
  const inboxPullRequests = useMemo(() => groupPullRequestsByWorkItem(pullRequests), [pullRequests])
  const rowsWithDrafts = useMemo(() => countDraftPullRequests(boardRows, inboxPullRequests), [boardRows, inboxPullRequests])
  const myPullRequests = useMemo(
    () => (myPrsOn
      ? getMyPullRequestEntries({
        rows: rowsWithDrafts,
        pullRequests,
        inboxPullRequests,
        currentUserId: pullRequestInbox.currentUserId,
        currentIterationName,
      })
      : []),
    [myPrsOn, rowsWithDrafts, pullRequests, inboxPullRequests, pullRequestInbox.currentUserId, currentIterationName],
  )
  const toReview = useMemo(() => getToReviewEntries(pullRequests, pullRequestInbox.currentUserId), [pullRequests, pullRequestInbox.currentUserId])

  const triageRules = hasTriageRules(triage.options)
  const triageEntries = useMemo(() => {
    if (!triageOn || !triageRules || triage.settingsError) return []
    const at = Date.now()
    return getTriageEntries(triage.result.items, triage.options.waitingTags, peekTriageVisit(selectedTeamId, at), at)
  }, [triageOn, triageRules, triage.settingsError, triage.result.items, triage.options.waitingTags, selectedTeamId])
  const triageNote = triageOn && peekTriageVisit(selectedTeamId) === null ? 'No earlier visit to Triage, so this lists the last week.' : undefined
  const sprintOn = isOn('sprint')
  const sprintEntries = useMemo(
    () => (sprintOn
      ? getSprintEntries(
        sprintForecast,
        sprintRecovery,
        currentIterationName,
        currentIterationName ? loadSprintSnoozes(selectedTeamId, currentIterationName) : {},
        new Date(),
      )
      : []),
    [sprintOn, sprintForecast, sprintRecovery, currentIterationName, selectedTeamId],
  )
  const pipelineEntries = useMemo(
    () => getFailedPipelineEntries(pipelineRuns.histories, Date.now()),
    [pipelineRuns.histories],
  )

  const queryEntries = useMemo(() => getQueryEntries(savedQueries.items, Date.now()), [savedQueries.items])
  const testEntries = useMemo(() => getTestAlertEntries(testHealth.alerts, preferences.testAlerts), [testHealth.alerts, preferences.testAlerts])

  // Snoozes end between reads, so the clock is read once per change of what is listed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => Date.now(), [hidden, myPullRequests, toReview, triageEntries, sprintEntries, queryEntries, pipelineEntries, testEntries])
  const view = <Value,>(entries: readonly InboxEntry<Value>[]) => filterInboxEntries(entries, { hidden, filter, now })

  const hideEntry = useCallback((entry: { key: string; signature: string }, action: InboxHideAction) => {
    const at = Date.now()
    const until = action === 'snooze-day' ? snoozeUntil(at, 1) : action === 'snooze-week' ? snoozeUntil(at, 7) : undefined
    updateHidden((current) => hideInboxItem(current, entry.key, entry.signature, at, until))
    setToast({ keys: [entry.key], message: HIDE_MESSAGES[action] })
  }, [updateHidden])
  const restoreEntries = useCallback((keys: readonly string[]) => {
    updateHidden((current) => keys.reduce((next, key) => restoreInboxItem(next, key), current))
  }, [updateHidden])

  const filtering = filter.trim() !== ''
  const limit = preferences.perSection
  const noIdentity = pullRequestInbox.syncedAt !== null && !pullRequestInbox.currentUserId
  const pullRequestError = pullRequestInbox.error ?? (noIdentity ? 'Azure DevOps could not identify you, so your pull requests cannot be listed.' : null)
  const myPullRequestsError = boardError
    ?? (currentUser.status === 'unavailable' && canLoad ? 'Azure DevOps could not identify you, so there is no way to tell which work items are yours.' : null)
    ?? pullRequestError
  const myPullRequestsLoading = currentUser.status === 'loading' || (isTeamDataLoading && boardRows.length === 0) || pullRequestInbox.loading

  const renderSection = (id: InboxSourceId) => {
    if (id === 'my-prs') {
      const { visible, hiddenKeys } = view(myPullRequests)
      return (
        <InboxSection
          key={id}
          source={id}
          entries={visible}
          limit={limit}
          loading={myPullRequestsLoading}
          error={myPullRequestsError}
          onRetry={pullRequestInbox.error ? pullRequestInbox.retry : refreshBoard}
          filtering={filtering}
          hiddenCount={hiddenKeys.length}
          onRestoreHidden={() => restoreEntries(hiddenKeys)}
          renderEntry={(entry) => {
            if (isPullRequestEntry(entry)) {
              return (
                <InboxPullRequestRow
                  key={entry.key}
                  entry={entry}
                  team={team!}
                  actions={pullRequestInbox.actions}
                  onHide={hideEntry}
                />
              )
            }
            if (!isWorkItemEntry(entry)) return null
            return (
              <InboxWorkItemRow
                key={entry.key}
                entry={entry}
                team={team!}
                currentIterationName={currentIterationName}
                inboxPullRequests={inboxPullRequests.get(entry.value.item.id)}
                editable={!entry.value.handedOff}
                currentUserId={pullRequestInbox.currentUserId}
                pullRequestActions={pullRequestInbox.error ? undefined : pullRequestInbox.actions}
                reloadingPullRequests={pullRequestInbox.reloadingKeys}
                onHide={hideEntry}
              />
            )
          }}
        />
      )
    }
    if (id === 'to-review') {
      const { visible, hiddenKeys } = view(toReview)
      return (
        <InboxSection
          key={id}
          source={id}
          entries={visible}
          limit={limit}
          loading={pullRequestInbox.loading}
          error={pullRequestError}
          onRetry={pullRequestInbox.retry}
          filtering={filtering}
          hiddenCount={hiddenKeys.length}
          onRestoreHidden={() => restoreEntries(hiddenKeys)}
          renderEntry={(entry) => (
            <InboxPullRequestRow
              key={entry.key}
              entry={entry}
              team={team!}
              actions={pullRequestInbox.actions}
              onReviewWait={onReviewWait}
              onHide={hideEntry}
            />
          )}
        />
      )
    }
    if (id === 'triage') {
      const { visible, hiddenKeys } = view(triageEntries)
      const error = triage.settingsError ?? triage.error
      return (
        <InboxSection
          key={id}
          source={id}
          entries={visible}
          limit={limit}
          loading={triage.isLoading}
          error={error}
          notSetUp={triageRules ? undefined : 'Triage is not set up for this team.'}
          onRetry={onRefresh}
          filtering={filtering}
          hiddenCount={hiddenKeys.length}
          onRestoreHidden={() => restoreEntries(hiddenKeys)}
          note={triageNote}
          renderEntry={(entry) => <InboxTriageRow key={entry.key} entry={entry} onHide={hideEntry} />}
        />
      )
    }
    if (id === 'sprint') {
      const { visible, hiddenKeys } = view(sprintEntries)
      return (
        <InboxSection
          key={id}
          source={id}
          entries={visible}
          limit={limit}
          loading={sprintForecast.status === 'loading'}
          error={sprintForecast.status === 'unavailable' ? sprintForecast.reason : null}
          onRetry={onRefresh}
          filtering={filtering}
          hiddenCount={hiddenKeys.length}
          onRestoreHidden={() => restoreEntries(hiddenKeys)}
          renderEntry={(entry) => <InboxSprintRow key={entry.key} entry={entry} team={team!} onHide={hideEntry} />}
        />
      )
    }
    if (id === 'queries') {
      const { visible, hiddenKeys } = view(queryEntries)
      return (
        <InboxSection
          key={id}
          source={id}
          entries={visible}
          limit={limit}
          loading={savedQueries.loading}
          error={savedQueries.error}
          notSetUp={savedQueries.pinned === 0 ? 'No queries are pinned.' : undefined}
          onRetry={() => setQueryNonce((current) => current + 1)}
          filtering={filtering}
          hiddenCount={hiddenKeys.length}
          onRestoreHidden={() => restoreEntries(hiddenKeys)}
          renderEntry={(entry) => <InboxQueryRow key={entry.key} entry={entry} team={team!} onHide={hideEntry} />}
        />
      )
    }
    if (id === 'pipelines') {
      const { visible, hiddenKeys } = view(pipelineEntries)
      return (
        <InboxSection
          key={id}
          source={id}
          entries={visible}
          limit={limit}
          loading={pipelineRuns.loading && pipelineEntries.length === 0}
          error={pipelineWatches.error}
          notSetUp={pipelineWatches.watches.length === 0 ? 'No pipelines are watched.' : undefined}
          onRetry={refreshPipelines}
          filtering={filtering}
          hiddenCount={hiddenKeys.length}
          onRestoreHidden={() => restoreEntries(hiddenKeys)}
          renderEntry={(entry) => <InboxPipelineRow key={entry.key} entry={entry} onHide={hideEntry} />}
        />
      )
    }
    if (id === 'tests') {
      const { visible, hiddenKeys } = view(testEntries)
      return (
        <InboxSection
          key={id}
          source={id}
          entries={visible}
          limit={limit}
          loading={testHealth.loading && testEntries.length === 0}
          error={testHealth.error}
          notSetUp={testHealth.configured === 0 ? 'No test pipelines are chosen.' : undefined}
          onRetry={() => setTestNonce((current) => current + 1)}
          filtering={filtering}
          hiddenCount={hiddenKeys.length}
          onRestoreHidden={() => restoreEntries(hiddenKeys)}
          renderEntry={(entry) => <InboxTestRow key={entry.key} entry={entry} onHide={hideEntry} />}
        />
      )
    }
    return null
  }

  const offSources = INBOX_SOURCE_IDS.filter((id) => !isOn(id))
  const showIntro = !preferences.introDismissed
  const showMoreSources = preferences.suggestMore && offSources.length > 0 && enabledSources.length > 0
  const toggleSource = (id: InboxSourceId, enabled: boolean) => onPreferencesChange((current) => setInboxSourceEnabled(current, id, enabled))

  let content
  if (!team) {
    content = <TeamConfigurationEmptyState pageLabel="Inbox" />
  } else if (!patConfigured) {
    content = <Box sx={{ p: 2 }}><PatMissingNotice /></Box>
  } else {
    content = (
      <Box component="section" aria-label="Inbox" sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto', p: 2, gap: 2 }}>
        {showIntro ? (
          <InboxIntroPanel
            onCustomize={() => setCustomizeOpen(true)}
            onDismiss={() => onPreferencesChange((current) => ({ ...current, introDismissed: true }))}
          />
        ) : null}
        {enabledSources.length === 0 ? (
          <Alert severity="info" action={<Button size="small" onClick={() => setCustomizeOpen(true)}>Customize</Button>}>
            No sources are turned on. Choose what the Inbox gathers in Customize.
          </Alert>
        ) : (
          <Box
            sx={preferences.layout === 'cards'
              ? { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 440px), 1fr))', gap: 2 }
              : { display: 'grid', gap: 2 }}
          >
            {enabledSources.map(renderSection)}
          </Box>
        )}
        {showMoreSources ? (
          <InboxMoreSourcesPanel
            sources={offSources}
            onEnable={(id) => toggleSource(id, true)}
            onHide={() => onPreferencesChange((current) => ({ ...current, suggestMore: false }))}
          />
        ) : null}
      </Box>
    )
  }

  return (
    <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <PageToolbar iconHref={svgInbox} title="Inbox" isPageTitle wrap>
        <QuickFilterField
          label="Quick filter the Inbox"
          value={filter}
          onChange={setFilter}
          onClear={() => setFilter('')}
          inputRef={quickFilterInputRef}
          disabled={!canLoad}
        />
        <TeamToolbarControls
          teamOptions={teamOptions}
          selectedTeamId={selectedTeamId}
          onTeamChange={onTeamChange}
          teamManagementUrl={teamManagementUrl}
          dividerOffset={1}
          beforeChildren={(
            <>
              <Typography variant="body-sm" sx={{ fontWeight: 700, whiteSpace: 'nowrap', '@container (max-width: 960px)': { display: 'none' } }}>
                View
              </Typography>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={preferences.layout}
                aria-label="Inbox view"
                onChange={(_event, value: InboxLayout | null) => {
                  if (value) onPreferencesChange((current) => ({ ...current, layout: value }))
                }}
              >
                {INBOX_LAYOUTS.map((key) => (
                  <ToggleButton key={key} value={key} render={<Button size="small" startIcon={<Icon href={LAYOUT_OPTIONS[key].icon} />} />}>
                    {LAYOUT_OPTIONS[key].label}
                  </ToggleButton>
                ))}
              </ToggleButtonGroup>
            </>
          )}
        >
          <IconButton label="Customize the Inbox" onClick={() => setCustomizeOpen(true)}>
            <Icon href={svgSettings} />
          </IconButton>
          <SyncStatus syncedAt={canLoad ? syncedAt : null} isLoading={loading} />
          <IconButton label="Refresh" onClick={refresh} disabled={!canLoad || loading} aria-busy={loading || undefined}>
            {loading ? <CircularProgress size={16} aria-hidden="true" /> : <Icon href={svgCloudSync} />}
          </IconButton>
        </TeamToolbarControls>
      </PageToolbar>

      {content}

      <InboxCustomizeDialog
        open={customizeOpen}
        onClose={() => setCustomizeOpen(false)}
        preferences={preferences}
        onChange={onPreferencesChange}
        onReset={onResetPreferences}
        startOnInbox={startOnInbox}
        onStartOnInboxChange={onStartOnInboxChange}
      />
      <Snackbar
        key={toast?.message}
        open={toast !== null}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        autoHideDuration={8000}
        onClose={(_event, reason) => {
          if (reason !== 'clickaway') setToast(null)
        }}
      >
        <Alert
          severity="info"
          role="status"
          sx={{ width: '100%', maxWidth: 560, boxShadow: 'var(--stratakit-shadow-surface-lg)' }}
          action={(
            <Button
              size="small"
              onClick={() => {
                if (toast) restoreEntries(toast.keys)
                setToast(null)
              }}
            >
              Undo
            </Button>
          )}
        >
          {toast?.message}
        </Alert>
      </Snackbar>
    </Box>
  )
}
