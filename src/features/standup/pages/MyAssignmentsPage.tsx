import { useMemo, useState, type RefObject } from 'react'
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  CircularProgress,
  IconButton,
  Paper,
  Skeleton,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgChat from '@stratakit/icons/chat.svg'
import svgCloudSync from '@stratakit/icons/cloud-sync.svg'
import svgPlay from '@stratakit/icons/play.svg'
import svgStatusUpdate from '@stratakit/icons/status-update.svg'
import svgUser from '@stratakit/icons/user.svg'
import { getTeamProfileLabel } from '../../../appSettings'
import type { IterationWindowInfo, TeamIterationOption, TeamMember, WorkItemSummary } from '../../../ado/types'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import { AdoErrorNotice } from '../components/AdoErrorNotice'
import { AssignmentsSprintRibbon } from '../components/AssignmentsSprintRibbon'
import { AssignmentsTable } from '../components/AssignmentsTable'
import { PageToolbar } from '../components/PageToolbar'
import { PatMissingNotice } from '../components/PatMissingNotice'
import { QuickFilterField } from '../components/QuickFilterField'
import { StandupNotesDialog } from '../components/StandupNotesDialog'
import { SyncStatus } from '../components/SyncStatus'
import { TeamConfigurationEmptyState } from '../components/TeamConfigurationEmptyState'
import { TeamToolbarControls, type TeamOption } from '../components/TeamToolbarControls'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { useAssignmentPullRequests } from '../hooks/useAssignmentPullRequests'
import { useAssignmentVisit } from '../hooks/useAssignmentVisit'
import type { CardChangeDetail } from '../hooks/useAdoHistoryHighlights'
import { useDoneHistory } from '../hooks/useDoneHistory'
import { usePinnedGroups } from '../hooks/usePinnedGroups'
import { useRememberedView } from '../hooks/useRememberedView'
import { formatSince, getAssignmentChanges, type AssignmentChange } from '../utils/assignmentChanges'
import { countDraftPullRequests, groupPullRequestsByWorkItem } from '../utils/assignmentPullRequests'
import { createBacklogSprintResolver } from '../utils/backlogSprint'
import { loadAssignmentsDoneWindow, saveAssignmentsDoneWindow } from '../utils/lastViews'
import {
  ASSIGNMENT_GROUPINGS,
  DEFAULT_DONE_WINDOW,
  DONE_WINDOWS,
  getAssignmentRows,
  getSprintEffortSegments,
  groupAssignments,
  isAssignedToViewer,
  matchesAssignmentFilter,
  resolveViewer,
  type AssignmentGrouping,
  type DoneWindow,
  type WorkItemAssignees,
} from '../utils/myAssignments'
import { getPreviousSprint } from '../utils/sprintLens'

const GROUPING_LABELS: Record<AssignmentGrouping, string> = {
  move: 'Next move',
  state: 'State',
}

const GROUPING_ICONS: Record<AssignmentGrouping, string> = {
  move: svgPlay,
  state: svgStatusUpdate,
}

const NO_CHANGES: ReadonlyMap<number, AssignmentChange> = new Map()

type MyAssignmentsPageProps = {
  patConfigured: boolean
  queryEngine: AdoQueryEngine | null
  rememberLastView: boolean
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
  /** The board's items, which the page narrows to the signed-in user's. */
  workItems: WorkItemSummary[]
  workItemsError: string | null
  /** The Development row each board item sits in, which is how items handed off to QA stay with the developer. */
  workItemAssignees: WorkItemAssignees
  assigneesError: string | null
  retryAssigneeHistory: () => void
  /** What last changed on each board item and who made the change, from the board's history read. Absent until that read finishes. */
  changeDetailsByItemId: Record<number, CardChangeDetail>
  pullRequestBoardItemsError: string | null
  currentIterationName: string | null
  iterationWindow: IterationWindowInfo
  teamIterations: TeamIterationOption[]
  teamIterationsError: string | null
  rolledOverItemIds: Record<number, boolean>
}

function AssignmentsLoadingState() {
  return (
    <Box role="status" aria-busy="true" aria-label="Loading your assignments" sx={{ p: 2 }}>
      <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
        <Skeleton variant="rectangular" height={36} />
        {Array.from({ length: 6 }, (_, index) => (
          <Box key={index} sx={{ height: 52, px: 2, display: 'flex', alignItems: 'center', gap: 4, borderTop: 1, borderColor: 'divider' }}>
            <Skeleton variant="text" width={index % 2 ? '38%' : '52%'} />
            <Skeleton variant="text" width={72} />
            <Skeleton variant="text" width={40} />
            <Skeleton variant="text" width={96} />
          </Box>
        ))}
      </Paper>
    </Box>
  )
}

export function MyAssignmentsPage({
  patConfigured,
  queryEngine,
  rememberLastView,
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
  assigneesError,
  retryAssigneeHistory,
  changeDetailsByItemId,
  pullRequestBoardItemsError,
  currentIterationName,
  iterationWindow,
  teamIterations,
  teamIterationsError,
  rolledOverItemIds,
}: MyAssignmentsPageProps) {
  const team = teamOptions.find((option) => option.id === selectedTeamId)
  const [grouping, setGrouping] = useRememberedView('assignments', ASSIGNMENT_GROUPINGS, rememberLastView)
  const [filter, setFilter] = useState('')
  // Kept whether or not the last view is remembered, so "Last 2 sprints" is still there next visit.
  const [doneWindow, setDoneWindowState] = useState<DoneWindow>(() => loadAssignmentsDoneWindow(DONE_WINDOWS) ?? DEFAULT_DONE_WINDOW)
  const setDoneWindow = (next: DoneWindow) => {
    setDoneWindowState(next)
    saveAssignmentsDoneWindow(next)
  }
  const currentUser = useCurrentUser(patConfigured ? queryEngine : null, { orgName: team?.orgName ?? '' })
  const viewer = useMemo(
    () => (currentUser.status === 'ready' ? resolveViewer(currentUser.user, members) : null),
    [currentUser, members],
  )
  const hasError = Boolean(teamIterationsError || membersError || workItemsError)
  // The board holds the current sprint's finished items; only the sprint before it needs a lookup, and only once asked for.
  const previousSprint = useMemo(() => getPreviousSprint(teamIterations, currentIterationName), [teamIterations, currentIterationName])
  const doneHistory = useDoneHistory({
    queryEngine: patConfigured ? queryEngine : null,
    team,
    enabled: doneWindow === 'two' && viewer !== null && !hasError,
    iterationPath: previousSprint?.path ?? null,
    members,
    reloadKey: teamDataSyncedAt,
  })
  const items = useMemo(() => {
    const onBoard = new Set(workItems.map((item) => item.id))
    const older = doneHistory.items.filter((item) => item.status === 'Done' && !onBoard.has(item.id))
    return older.length > 0 ? [...workItems, ...older] : workItems
  }, [workItems, doneHistory.items])
  const assignees = useMemo(
    () => (doneHistory.items.length > 0 ? { ...doneHistory.assignees, ...workItemAssignees } : workItemAssignees),
    [doneHistory.items, doneHistory.assignees, workItemAssignees],
  )
  const boardRows = useMemo(
    () => (viewer ? getAssignmentRows(items, viewer, { currentIterationName, teamIterations, rolledOverItemIds, doneWindow, workItemAssignees: assignees }) : []),
    [viewer, items, currentIterationName, teamIterations, rolledOverItemIds, doneWindow, assignees],
  )
  // The inbox is read once an item has a pull request, to show drafts and offer the quick actions on the rest.
  const hasPullRequests = useMemo(() => boardRows.some((row) => row.openPullRequests.length > 0 || row.otherPullRequestCount > 0), [boardRows])
  const pullRequestInbox = useAssignmentPullRequests({
    queryEngine: patConfigured ? queryEngine : null,
    team,
    enabled: viewer !== null && !hasError && hasPullRequests,
    reloadKey: teamDataSyncedAt,
    onBoardRefresh: onRefresh,
  })
  const inboxPullRequests = useMemo(() => groupPullRequestsByWorkItem(pullRequestInbox.pullRequests), [pullRequestInbox.pullRequests])
  const rows = useMemo(() => countDraftPullRequests(boardRows, inboxPullRequests), [boardRows, inboxPullRequests])
  // Only items on the board that are the viewer's can be edited; one handed off, or found only by the done lookup, can't.
  const editableIds = useMemo(() => {
    const onBoard = new Set(workItems.map((item) => item.id))
    return new Set(rows.filter((row) => !row.handedOff && onBoard.has(row.item.id)).map((row) => row.item.id))
  }, [rows, workItems])
  const { pins, pendingMoves } = usePinnedGroups(rows, grouping, teamDataSyncedAt, isTeamDataLoading)
  const filtering = filter.trim() !== ''
  const [changedOnly, setChangedOnly] = useState(false)
  const [notesOpen, setNotesOpen] = useState(false)
  const visit = useAssignmentVisit(selectedTeamId)
  // Item histories load after the board does; until they have, nothing is known to have changed, and saying so would mislead.
  const changesKnown = rows.length === 0 || rows.some((row) => changeDetailsByItemId[row.item.id] !== undefined)
  const changes = useMemo(
    () => (viewer && changesKnown ? getAssignmentChanges(rows, changeDetailsByItemId, viewer, visit.baselineAt) : NO_CHANGES),
    [viewer, changesKnown, rows, changeDetailsByItemId, visit.baselineAt],
  )
  const changesSince = useMemo(() => formatSince(visit.baselineAt, Date.now()), [visit.baselineAt])
  const showChangedOnly = changedOnly && changes.size > 0
  const narrowing = filtering || showChangedOnly
  const filteredRows = useMemo(
    () => (narrowing ? rows.filter((row) => (!filtering || matchesAssignmentFilter(row.item, filter)) && (!showChangedOnly || changes.has(row.item.id))) : rows),
    [rows, filter, filtering, showChangedOnly, changes, narrowing],
  )
  const groups = useMemo(() => groupAssignments(filteredRows, grouping, pins), [filteredRows, grouping, pins])
  const segments = useMemo(() => getSprintEffortSegments(rows, currentIterationName), [rows, currentIterationName])
  const resolveSprint = useMemo(() => createBacklogSprintResolver(teamIterations), [teamIterations])
  // An item whose history could not be read can't be placed in anyone's row, so one handed off by the viewer may be missing.
  const unplacedCount = useMemo(
    () => (viewer ? workItems.filter((item) => workItemAssignees[item.id]?.kind === 'history-unavailable' && !isAssignedToViewer(item, viewer)).length : 0),
    [viewer, workItems, workItemAssignees],
  )

  const identifying = currentUser.status === 'loading'
  // A refresh keeps the rows on screen; only the first load has nothing to show.
  const loading = !hasError && (identifying || (isTeamDataLoading && rows.length === 0))
  const canList = Boolean(team) && patConfigured && !hasError && viewer !== null
  const waitingOnOthers = groups.find((group) => group.key === 'waiting')?.rows.length ?? 0

  let content
  if (!team) {
    content = <TeamConfigurationEmptyState pageLabel="My assignments" />
  } else if (!patConfigured) {
    content = <Box sx={{ p: 2 }}><PatMissingNotice /></Box>
  } else if (teamIterationsError) {
    content = (
      <Alert role="alert" severity="error" action={<Button size="small" onClick={onRefresh}>Retry</Button>} sx={{ m: 2 }}>
        <AlertTitle>Unable to load team iterations</AlertTitle>
        Azure DevOps team settings/iterations request failed: {teamIterationsError} Your items are withheld because the sprint selection could not be verified. Refresh to retry.
      </Alert>
    )
  } else if (membersError) {
    content = <AdoErrorNotice title="Unable to load team members" message={membersError} />
  } else if (workItemsError) {
    content = <AdoErrorNotice title="Unable to load work items" message={workItemsError} />
  } else if (currentUser.status === 'unavailable') {
    content = (
      <Alert role="alert" severity="warning" sx={{ m: 2 }}>
        <AlertTitle>Unable to identify you</AlertTitle>
        Azure DevOps could not identify the signed-in user, so there is no way to tell which work items are yours. Refresh to try again.
      </Alert>
    )
  } else if (loading) {
    content = <AssignmentsLoadingState />
  } else {
    content = (
      <>
        <AssignmentsSprintRibbon
          iteration={iterationWindow.current}
          sprintName={currentIterationName}
          segments={segments}
          changes={changesKnown && rows.length > 0 ? {
            count: changes.size,
            since: changesSince,
            changedOnly: showChangedOnly,
            onToggleChangedOnly: () => setChangedOnly((current) => !current),
            onMarkAllSeen: () => {
              visit.markAllSeen()
              setChangedOnly(false)
            },
          } : undefined}
        />
        <Box component="section" aria-label="My assignments" sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto', p: 2, gap: 1 }}>
          {pullRequestBoardItemsError ? (
            <Alert role="alert" severity="warning">
              <AlertTitle>Pull request data unavailable</AlertTitle>
              {pullRequestBoardItemsError} Check that your Azure DevOps PAT has Code (Read) access and your account can access the repository, then refresh to try again.
            </Alert>
          ) : null}
          {pullRequestInbox.error ? (
            <Alert role="alert" severity="warning" action={<Button size="small" onClick={pullRequestInbox.retry}>Retry</Button>}>
              <AlertTitle>Pull request details unavailable</AlertTitle>
              {pullRequestInbox.error} Pull requests show as the board has them, without drafts or quick actions.
            </Alert>
          ) : null}
          {assigneesError ? (
            <Alert role="alert" severity="warning" action={<Button size="small" onClick={retryAssigneeHistory}>Retry</Button>}>
              <AlertTitle>Handed-off items unavailable</AlertTitle>
              {assigneesError} Items you developed that QA has now are listed once this succeeds; your own items are shown.
            </Alert>
          ) : unplacedCount > 0 ? (
            <Alert role="status" severity="warning" action={<Button size="small" onClick={retryAssigneeHistory}>Retry</Button>}>
              Work-item history is unavailable for {unplacedCount} {unplacedCount === 1 ? 'item' : 'items'}, so any you handed off may be missing here.
            </Alert>
          ) : null}
          {rows.length === 0 ? (
            <Paper variant="outlined" role="status" sx={{ p: 3, textAlign: 'center' }}>
              <Typography variant="body-md">Nothing is assigned to you in {getTeamProfileLabel(team)}.</Typography>
              <Typography variant="body-sm" color="text.secondary" sx={{ mt: 0.5 }}>
                This page lists the work items on the Development board, so the sprint, work item type, and hidden tag settings there decide what can appear.
              </Typography>
            </Paper>
          ) : null}
          {rows.length > 0 && filteredRows.length === 0 ? (
            <Paper variant="outlined" role="status" sx={{ p: 3, textAlign: 'center' }}>
              <Typography variant="body-md">
                {showChangedOnly ? 'No changed assignments match the quick filter. Clear it to see all changes.' : `No assignments match the quick filter. Clear it to see all ${rows.length}.`}
              </Typography>
            </Paper>
          ) : (
            <AssignmentsTable
              groups={groups}
              team={team}
              currentIterationName={currentIterationName}
              resolveSprint={resolveSprint}
              filtering={narrowing}
              inboxPullRequests={inboxPullRequests}
              editableIds={editableIds}
              pendingMoves={pendingMoves}
              changes={changes}
              currentUserId={pullRequestInbox.currentUserId}
              pullRequestActions={pullRequestInbox.error ? undefined : pullRequestInbox.actions}
              reloadingPullRequests={pullRequestInbox.reloadingKeys}
              allClear={narrowing || rows.length === 0 ? undefined : `All clear. Nothing is waiting on you right now${waitingOnOthers > 0 ? `; ${waitingOnOthers} ${waitingOnOthers === 1 ? 'item is' : 'items are'} waiting on others` : ''}.`}
              done={{
                value: doneWindow,
                onChange: setDoneWindow,
                loading: doneHistory.status === 'loading',
                error: doneHistory.error,
                onRetry: doneHistory.retry,
              }}
            />
          )}
        </Box>
      </>
    )
  }

  return (
    <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <PageToolbar iconHref={svgUser} title="My assignments" isPageTitle wrap>
        <QuickFilterField
          label="Quick filter assignments"
          value={filter}
          onChange={setFilter}
          onClear={() => setFilter('')}
          inputRef={quickFilterInputRef}
          disabled={!canList}
          resultStatus={canList ? `${filteredRows.length} of ${rows.length} ${rows.length === 1 ? 'item' : 'items'}` : ''}
        />
        <Button
          size="small"
          variant="contained"
          color="primary"
          startIcon={<Icon href={svgChat} />}
          disabled={!canList || rows.length === 0}
          onClick={() => setNotesOpen(true)}
          sx={{ flexShrink: 0, whiteSpace: 'nowrap' }}
        >
          Standup notes
        </Button>
        <Box sx={{ ml: 'auto', display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <Typography variant="body-sm" sx={{ fontWeight: 700, whiteSpace: 'nowrap', '@container (max-width: 960px)': { display: 'none' } }}>
              View
            </Typography>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={grouping}
              aria-label="Assignments view"
              onChange={(_event, value: AssignmentGrouping | null) => {
                if (value) setGrouping(value)
              }}
            >
              {ASSIGNMENT_GROUPINGS.map((key) => (
                <ToggleButton
                  key={key}
                  value={key}
                  render={<Button size="small" startIcon={<Icon href={GROUPING_ICONS[key]} />} />}
                >
                  {GROUPING_LABELS[key]}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
          <TeamToolbarControls
            teamOptions={teamOptions}
            selectedTeamId={selectedTeamId}
            onTeamChange={onTeamChange}
            teamManagementUrl={teamManagementUrl}
            dividerOffset={0}
          >
            <SyncStatus syncedAt={team && patConfigured ? teamDataSyncedAt : null} isLoading={isTeamDataLoading} />
            <IconButton label="Refresh" onClick={onRefresh} disabled={!team || !patConfigured || isTeamDataLoading} aria-busy={isTeamDataLoading || undefined}>
              {isTeamDataLoading ? <CircularProgress size={16} aria-hidden="true" /> : <Icon href={svgCloudSync} />}
            </IconButton>
          </TeamToolbarControls>
        </Box>
      </PageToolbar>
      {content}
      {notesOpen && viewer ? (
        <StandupNotesDialog
          rows={rows}
          detailsByItemId={changeDetailsByItemId}
          viewer={viewer}
          members={members}
          currentIterationName={currentIterationName}
          pullRequestsByItemId={inboxPullRequests}
          queryEngine={patConfigured ? queryEngine : null}
          team={team}
          userId={currentUser.status === 'ready' ? currentUser.user.id : undefined}
          onClose={() => setNotesOpen(false)}
        />
      ) : null}
    </Box>
  )
}
