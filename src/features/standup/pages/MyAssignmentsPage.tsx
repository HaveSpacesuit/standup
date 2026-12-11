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
import svgCloudSync from '@stratakit/icons/cloud-sync.svg'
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
import { SyncStatus } from '../components/SyncStatus'
import { TeamConfigurationEmptyState } from '../components/TeamConfigurationEmptyState'
import { TeamToolbarControls, type TeamOption } from '../components/TeamToolbarControls'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { useRememberedView } from '../hooks/useRememberedView'
import { createBacklogSprintResolver } from '../utils/backlogSprint'
import {
  ASSIGNMENT_GROUPINGS,
  getAssignmentRows,
  getSprintEffortSegments,
  groupAssignments,
  matchesAssignmentFilter,
  resolveViewer,
  type AssignmentGrouping,
} from '../utils/myAssignments'

const GROUPING_LABELS: Record<AssignmentGrouping, string> = {
  move: 'Next move',
  state: 'State',
}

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
  const currentUser = useCurrentUser(patConfigured ? queryEngine : null, { orgName: team?.orgName ?? '' })
  const viewer = useMemo(
    () => (currentUser.status === 'ready' ? resolveViewer(currentUser.user, members) : null),
    [currentUser, members],
  )
  const rows = useMemo(
    () => (viewer ? getAssignmentRows(workItems, viewer, { currentIterationName, teamIterations, rolledOverItemIds }) : []),
    [viewer, workItems, currentIterationName, teamIterations, rolledOverItemIds],
  )
  const filteredRows = useMemo(
    () => (filter.trim() ? rows.filter((row) => matchesAssignmentFilter(row.item, filter)) : rows),
    [rows, filter],
  )
  const groups = useMemo(() => groupAssignments(filteredRows, grouping), [filteredRows, grouping])
  const segments = useMemo(() => getSprintEffortSegments(rows.map((row) => row.item), currentIterationName), [rows, currentIterationName])
  const resolveSprint = useMemo(() => createBacklogSprintResolver(teamIterations), [teamIterations])

  const hasError = Boolean(teamIterationsError || membersError || workItemsError)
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
        <AssignmentsSprintRibbon iteration={iterationWindow.current} sprintName={currentIterationName} segments={segments} />
        <Box component="section" aria-label="My assignments" sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'auto', p: 2, gap: 1 }}>
          {pullRequestBoardItemsError ? (
            <Alert role="alert" severity="warning">
              <AlertTitle>Pull request data unavailable</AlertTitle>
              {pullRequestBoardItemsError} Check that your Azure DevOps PAT has Code (Read) access and your account can access the repository, then refresh to try again.
            </Alert>
          ) : null}
          {rows.length === 0 ? (
            <Paper variant="outlined" role="status" sx={{ p: 3, textAlign: 'center' }}>
              <Typography variant="body-md">Nothing is assigned to you in {getTeamProfileLabel(team)}.</Typography>
              <Typography variant="body-sm" color="text.secondary" sx={{ mt: 0.5 }}>
                This page lists the work items on the Development board, so the sprint, work item type, and hidden tag settings there decide what can appear.
              </Typography>
            </Paper>
          ) : filteredRows.length === 0 ? (
            <Paper variant="outlined" role="status" sx={{ p: 3, textAlign: 'center' }}>
              <Typography variant="body-md">No assignments match the quick filter. Clear it to see all {rows.length}.</Typography>
            </Paper>
          ) : (
            <AssignmentsTable
              groups={groups}
              team={team}
              currentIterationName={currentIterationName}
              resolveSprint={resolveSprint}
              allClear={filter.trim() ? undefined : `All clear. Nothing is waiting on you right now${waitingOnOthers > 0 ? `; ${waitingOnOthers} ${waitingOnOthers === 1 ? 'item is' : 'items are'} waiting on others` : ''}.`}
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
        <Box sx={{ ml: 'auto', display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <Typography variant="body-sm" sx={{ fontWeight: 700, whiteSpace: 'nowrap', '@container (max-width: 960px)': { display: 'none' } }}>
              Group by
            </Typography>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={grouping}
              aria-label="Group assignments by"
              onChange={(_event, value: AssignmentGrouping | null) => {
                if (value) setGrouping(value)
              }}
            >
              {ASSIGNMENT_GROUPINGS.map((key) => (
                <ToggleButton key={key} value={key} render={<Button size="small" />}>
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
    </Box>
  )
}
