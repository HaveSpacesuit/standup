import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Box, Button, CircularProgress, IconButton, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgCheckmark from '@stratakit/icons/checkmark.svg'
import svgChevronDown from '@stratakit/icons/chevron-down.svg'
import svgChevronRight from '@stratakit/icons/chevron-right.svg'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { TagRule } from '../../../ado/workItemStatus'
import type { TeamProfile } from '../../../appSettings'
import { useAssignmentPullRequests } from '../hooks/useAssignmentPullRequests'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { useClearSections } from '../hooks/useClearSections'
import { useCurrentUser } from '../hooks/useCurrentUser'
import { useInboxGroupStatus, type InboxStatusReporter } from '../hooks/useInboxGroupStatus'
import { usePullRequestReviewWaits } from '../hooks/usePullRequestReviewWaits'
import { useSavedQueryInbox } from '../hooks/useSavedQueryInbox'
import { useTeamInboxData } from '../hooks/useTeamInboxData'
import type { AssignmentOptions } from '../utils/assignmentOptions'
import { countDraftPullRequests, getPullRequestKey, groupPullRequestsByWorkItem } from '../utils/assignmentPullRequests'
import type { AutoRefreshOptions } from '../utils/autoRefresh'
import type { CardHighlightOptions } from '../utils/cardHighlightOptions'
import { canFoldInboxSections } from '../utils/inboxClearSections'
import {
  countTriageQueueRest,
  describeTriageAllClear,
  describeTriageBaseline,
  getMyPullRequestEntries,
  getQueryEntries,
  getSprintEntries,
  getToReviewEntries,
  getTriageEntries,
  isPullRequestEntry,
  isWorkItemEntry,
} from '../utils/inboxEntries'
import type { InboxHidden, InboxLayout, TeamInboxSourceId } from '../utils/inboxPreferences'
import { inboxNeedsBoard } from '../utils/inboxPreferences'
import { getAssignmentRows, resolveViewer } from '../utils/myAssignments'
import { loadSprintSnoozes } from '../utils/sprintRecoverySnooze'
import { hasTriageRules, type TriageSettings } from '../utils/triageOptions'
import { peekTriageVisit } from '../utils/triageVisits'
import { INBOX_SOURCE_META } from './inboxDisplay'
import { InboxPullRequestRow } from './InboxPullRequestRow'
import { InboxQueryRow, InboxSprintRow, InboxTriageRow } from './InboxSourceRows'
import { createInboxSectionBuilder, type InboxSectionModel } from './inboxSectionBuilder'
import { InboxSectionGrid } from './InboxSectionGrid'
import type { InboxHideAction } from './InboxSection'
import { InboxWorkItemRow } from './InboxWorkItemRow'
import { WorkItemEditingProvider } from './WorkItemEditing'
import { TERTIARY_TEXT_COLOR } from './developmentCardDisplay'

/** What every group of sections is given by the page. */
export type InboxGroupCommon = {
  /** Null while there is no connection to Azure DevOps. */
  queryEngine: AdoQueryEngine | null
  autoRefresh: AutoRefreshOptions
  hidden: InboxHidden
  filter: string
  /** How many items a section lists before "Show all". */
  limit: number
  layout: InboxLayout
  /** Counts the page's refreshes; a group reads again whenever it goes up. */
  refreshNonce: number
  onHide: (entry: { key: string; signature: string }, action: InboxHideAction) => void
  onRestoreHidden: (keys: readonly string[]) => void
  onStatusChange: InboxStatusReporter
}

export type InboxTeamGroupProps = InboxGroupCommon & {
  team: TeamProfile
  /** The team's sources that are on, in the order the page lists them. */
  sources: readonly TeamInboxSourceId[]
  /** Several teams are listed, so each is introduced by its name and can be folded away. */
  showHeading: boolean
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
  /** Selects the team, so the page a section links to opens on it. */
  onOpenTeamPage: (teamId: string) => void
  tagRulesByTeam: Record<string, TagRule[]>
  assignmentOptionsByTeam: Record<string, AssignmentOptions>
  assignmentCardHighlightOptions?: CardHighlightOptions
  triageSettingsByTeam: Record<string, TriageSettings>
}

type FrameProps = {
  team: TeamProfile
  showHeading: boolean
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
  summary?: ReactNode
  actions?: ReactNode
  children?: ReactNode
}

function TeamGroupFrame({ team, showHeading, collapsed, onCollapsedChange, summary, actions, children }: FrameProps) {
  if (!showHeading) return <>{children}</>
  const name = team.displayName
  return (
    <Box component="section" aria-label={name} data-inbox-team={team.id} sx={{ display: 'grid', gap: 1.5, alignContent: 'start' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 32 }}>
        <IconButton
          size="small"
          label={collapsed ? `Show ${name}` : `Hide ${name}`}
          aria-expanded={!collapsed}
          onClick={() => onCollapsedChange(!collapsed)}
        >
          <Icon href={collapsed ? svgChevronRight : svgChevronDown} />
        </IconButton>
        <Typography variant="headline-sm" render={<h2 />} sx={{ fontWeight: 700, m: 0 }}>{name}</Typography>
        {summary}
        {actions ? <Box sx={{ ml: 'auto', flex: 'none' }}>{actions}</Box> : null}
      </Box>
      {children}
    </Box>
  )
}

const summarySx = { display: 'inline-flex', alignItems: 'center', gap: 0.75, color: TERTIARY_TEXT_COLOR, minWidth: 0 } as const

/** A team's sections. A team that is folded away is not read at all, so it costs nothing until it is shown. */
export function InboxTeamGroup(props: InboxTeamGroupProps) {
  const { team, showHeading, collapsed, onCollapsedChange } = props
  if (showHeading && collapsed) {
    return <TeamGroupFrame team={team} showHeading collapsed onCollapsedChange={onCollapsedChange} />
  }
  return <InboxTeamSections {...props} />
}

function InboxTeamSections({
  team,
  sources,
  showHeading,
  collapsed,
  onCollapsedChange,
  onOpenTeamPage,
  tagRulesByTeam,
  assignmentOptionsByTeam,
  assignmentCardHighlightOptions,
  triageSettingsByTeam,
  queryEngine,
  autoRefresh,
  hidden,
  filter,
  limit,
  layout,
  refreshNonce,
  onHide,
  onRestoreHidden,
  onStatusChange,
}: InboxTeamGroupProps) {
  const canLoad = queryEngine !== null
  const myPrsOn = sources.includes('my-prs')
  const toReviewOn = sources.includes('to-review')
  const sprintOn = sources.includes('sprint')
  const triageOn = sources.includes('triage')
  const queriesOn = sources.includes('queries')
  const boardOn = inboxNeedsBoard(sources)
  const [showWhenClear, setShowWhenClear] = useState(false)

  const data = useTeamInboxData({
    queryEngine,
    team,
    sources,
    tagRulesByTeam,
    assignmentOptionsByTeam,
    cardHighlightOptions: assignmentCardHighlightOptions,
    triageSettingsByTeam,
  })

  // My pull requests reads the Development board, which is loaded only while a source needs it.
  const currentUser = useCurrentUser(canLoad && myPrsOn ? queryEngine : null, { orgName: team.orgName })
  const viewer = useMemo(
    () => (currentUser.status === 'ready' ? resolveViewer(currentUser.user, data.members) : null),
    [currentUser, data.members],
  )
  const boardRows = useMemo(
    () => (viewer && myPrsOn && !data.boardError
      ? getAssignmentRows(data.boardItems, viewer, {
        currentIterationName: data.currentIterationName,
        teamIterations: data.teamIterations,
        rolledOverItemIds: data.rolledOverItemIds,
        doneWindow: 'sprint',
        workItemAssignees: data.workItemAssignees,
      })
      : []),
    [viewer, myPrsOn, data.boardError, data.boardItems, data.currentIterationName, data.teamIterations, data.rolledOverItemIds, data.workItemAssignees],
  )

  // Explicit PR refreshes bypass the cache, even when the board is on.
  const [pullRequestNonce, setPullRequestNonce] = useState(0)
  const [queryNonce, setQueryNonce] = useState(0)
  const refreshPullRequests = () => setPullRequestNonce((current) => current + 1)
  const refreshQueries = () => setQueryNonce((current) => current + 1)
  const refreshTeamBoard = () => data.refreshBoard(true)
  const refreshTeam = () => {
    data.refresh(true)
    if (!boardOn) refreshPullRequests()
  }
  const pullRequestInbox = useAssignmentPullRequests({
    queryEngine,
    team,
    enabled: canLoad && (myPrsOn || toReviewOn),
    reloadKey: boardOn ? data.syncedAt : null,
    onBoardRefresh: refreshTeam,
    refreshNonce: pullRequestNonce,
  })

  const savedQueries = useSavedQueryInbox({
    adoQueryEngine: queryEngine,
    team,
    enabled: queriesOn,
    reloadNonce: queryNonce,
  })

  const runPageRefresh = () => {
    refreshTeam()
    refreshQueries()
  }
  const latestPageRefresh = useRef(runPageRefresh)
  const handledRefresh = useRef(refreshNonce)
  useEffect(() => {
    latestPageRefresh.current = runPageRefresh
  })
  useEffect(() => {
    if (refreshNonce === handledRefresh.current) return
    handledRefresh.current = refreshNonce
    latestPageRefresh.current()
  }, [refreshNonce])

  useAutoRefresh({
    options: autoRefresh,
    active: canLoad && boardOn,
    scope: `inbox-board:${team.id}`,
    syncedAt: data.syncedAt,
    isLoading: data.boardLoading,
    onRefresh: () => data.refresh(false),
  })
  useAutoRefresh({
    options: autoRefresh,
    active: canLoad && !boardOn && pullRequestInbox.syncedAt !== null,
    scope: `inbox:${team.id}`,
    syncedAt: pullRequestInbox.syncedAt,
    isLoading: pullRequestInbox.reading,
    onRefresh: () => setPullRequestNonce((current) => current + 1),
  })
  useAutoRefresh({
    options: autoRefresh,
    active: canLoad && queriesOn,
    scope: `inbox-queries:${team.id}`,
    syncedAt: savedQueries.checkedAt,
    isLoading: savedQueries.loading,
    onRefresh: () => setQueryNonce((current) => current + 1),
  })

  const syncedAt = boardOn ? data.syncedAt : pullRequestInbox.syncedAt
  const loading = (boardOn ? data.boardLoading || pullRequestInbox.reading : pullRequestInbox.reading)
    || (triageOn && data.triage.isLoading)
    || savedQueries.loading
  useInboxGroupStatus(team.id, loading, syncedAt, onStatusChange)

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
        currentIterationName: data.currentIterationName,
      })
      : []),
    [myPrsOn, rowsWithDrafts, pullRequests, inboxPullRequests, pullRequestInbox.currentUserId, data.currentIterationName],
  )
  const toReview = useMemo(() => getToReviewEntries(pullRequests, pullRequestInbox.currentUserId), [pullRequests, pullRequestInbox.currentUserId])

  const { triage } = data
  const triageRules = hasTriageRules(triage.options)
  const { entries: triageEntries, allClear: triageAllClear, note: triageNote } = useMemo(() => {
    if (!triageOn || !triageRules || triage.settingsError) return { entries: [], allClear: undefined, note: undefined }
    const at = Date.now()
    const { items } = triage.result
    const { waitingTags } = triage.options
    // Peeked, not recorded: only the Triage page notes a visit, so looking here never uses up what is new there.
    const lastVisit = peekTriageVisit(team.id, at)
    return {
      entries: getTriageEntries(items, waitingTags, lastVisit),
      allClear: describeTriageAllClear(countTriageQueueRest(items, waitingTags, lastVisit)),
      note: describeTriageBaseline(lastVisit, at),
    }
  }, [triageOn, triageRules, triage.settingsError, triage.result.items, triage.options.waitingTags, team.id])
  const sprintEntries = useMemo(
    () => (sprintOn
      ? getSprintEntries(
        data.sprintForecast,
        data.sprintRecovery,
        data.currentIterationName,
        data.currentIterationName ? loadSprintSnoozes(team.id, data.currentIterationName) : {},
        new Date(),
        team.id,
      )
      : []),
    [sprintOn, data.sprintForecast, data.sprintRecovery, data.currentIterationName, team.id],
  )
  const queryEntries = useMemo(() => getQueryEntries(savedQueries.items, Date.now()), [savedQueries.items])

  // Snoozes end between reads, so the clock is read once per change of what is listed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => Date.now(), [hidden, myPullRequests, toReview, triageEntries, sprintEntries, queryEntries])

  const noIdentity = pullRequestInbox.syncedAt !== null && !pullRequestInbox.currentUserId
  const pullRequestError = pullRequestInbox.error ?? (noIdentity ? 'Azure DevOps could not identify you, so your pull requests cannot be listed.' : null)
  const myPullRequestsError = data.boardError
    ?? (currentUser.status === 'unavailable' && canLoad ? 'Azure DevOps could not identify you, so there is no way to tell which work items are yours.' : null)
    ?? pullRequestError
  const myPullRequestsLoading = currentUser.status === 'loading' || (data.boardLoading && boardRows.length === 0) || pullRequestInbox.loading

  const grouped = showHeading
  const section = createInboxSectionBuilder({
    hidden,
    filter,
    now,
    limit,
    headingLevel: grouped ? 'h3' : 'h2',
    onRestoreHidden,
    onOpenPage: grouped ? () => onOpenTeamPage(team.id) : undefined,
  })

  const sprintRefresh = { busy: data.boardLoading || data.sprintForecast.status === 'loading', onRefresh: refreshTeamBoard }

  const buildSection = (id: TeamInboxSourceId): InboxSectionModel => {
    switch (id) {
      case 'my-prs':
        return section(id, myPullRequests, {
          loading: myPullRequestsLoading,
          error: myPullRequestsError,
          refreshing: data.boardLoading || pullRequestInbox.reading,
          onRefresh: pullRequestInbox.error ? refreshPullRequests : refreshTeamBoard,
          renderEntry: (entry) => {
            if (isPullRequestEntry(entry)) {
              return <InboxPullRequestRow key={entry.key} entry={entry} team={team} actions={pullRequestInbox.actions} reloading={pullRequestInbox.reloadingKeys.has(getPullRequestKey(entry.value.pr))} onReload={pullRequestInbox.reloadPullRequest} onHide={onHide} />
            }
            if (!isWorkItemEntry(entry)) return null
            return (
              <InboxWorkItemRow
                key={entry.key}
                entry={entry}
                team={team}
                currentIterationName={data.currentIterationName}
                inboxPullRequests={inboxPullRequests.get(entry.value.item.id)}
                editable={!entry.value.handedOff}
                currentUserId={pullRequestInbox.currentUserId}
                pullRequestActions={pullRequestInbox.error ? undefined : pullRequestInbox.actions}
                reloadingPullRequests={pullRequestInbox.reloadingKeys}
                onReloadPullRequest={pullRequestInbox.reloadPullRequest}
                onHide={onHide}
              />
            )
          },
        })
      case 'to-review':
        return section(id, toReview, {
          loading: pullRequestInbox.loading,
          error: pullRequestError,
          refreshing: pullRequestInbox.reading,
          onRefresh: refreshPullRequests,
          renderEntry: (entry) => (
            <InboxPullRequestRow key={entry.key} entry={entry} team={team} actions={pullRequestInbox.actions} reloading={pullRequestInbox.reloadingKeys.has(getPullRequestKey(entry.value.pr))} onReload={pullRequestInbox.reloadPullRequest} onReviewWait={onReviewWait} onHide={onHide} />
          ),
        })
      case 'sprint':
        return section(id, sprintEntries, {
          loading: data.sprintForecast.status === 'loading',
          error: data.sprintForecast.status === 'unavailable' ? data.sprintForecast.reason : null,
          refreshing: sprintRefresh.busy,
          onRefresh: refreshTeamBoard,
          renderEntry: (entry) => <InboxSprintRow key={entry.key} entry={entry} team={team} refresh={sprintRefresh} onHide={onHide} />,
        })
      case 'triage':
        return section(id, triageEntries, {
          loading: triage.isLoading,
          error: triage.settingsError ?? triage.error,
          notSetUp: triageRules ? undefined : 'Triage is not set up for this team.',
          allClear: triageAllClear,
          onRefresh: data.refreshTriage,
          note: triageNote,
          renderEntry: (entry) => <InboxTriageRow key={entry.key} entry={entry} onHide={onHide} />,
        })
      case 'queries':
        return section(id, queryEntries, {
          loading: savedQueries.loading,
          error: savedQueries.error,
          notSetUp: savedQueries.pinned === 0 ? 'No queries are pinned.' : undefined,
          onRefresh: refreshQueries,
          renderEntry: (entry) => <InboxQueryRow key={entry.key} entry={entry} team={team} onHide={onHide} />,
        })
    }
  }
  const sections = sources.map(buildSection)
  const clear = useClearSections(sections)

  const total = sections.reduce((sum, model) => sum + model.count, 0)
  const clearLabels = sections.filter((model) => clear.has(model.id) && !model.notSetUp).map((model) => INBOX_SOURCE_META[model.id].label)
  // Under a team's name, a team with nothing to do takes one line, so teams that need you are not pushed down the page.
  const allClear = grouped && sections.length > 0 && canFoldInboxSections(sections, clear) && clearLabels.length > 0
  const folded = allClear && !showWhenClear

  let summary: ReactNode = null
  if (grouped && folded) {
    summary = (
      <Typography variant="body-sm" component="span" sx={summarySx}>
        <Icon href={svgCheckmark} />
        {filter.trim() ? 'Nothing here matches the quick filter.' : `All clear: ${clearLabels.join(', ')}`}
        {loading ? <CircularProgress size={14} aria-label={`Updating ${team.displayName}`} /> : null}
      </Typography>
    )
  } else if (grouped) {
    summary = (
      <Typography variant="body-sm" component="span" sx={summarySx}>
        {sections.length > 0 && !loading ? `${total} ${total === 1 ? 'item' : 'items'}` : null}
        {loading ? <CircularProgress size={14} aria-label={`Updating ${team.displayName}`} /> : null}
      </Typography>
    )
  }

  let body: ReactNode = null
  if (sections.length === 0) {
    body = (
      <Typography variant="body-sm" role="status" sx={{ color: 'text.secondary', pl: 5 }}>
        No sources are turned on for this team. Choose them in Customize.
      </Typography>
    )
  } else if (!folded) {
    body = <InboxSectionGrid layout={layout}>{sections.map((model) => model.render(clear.has(model.id)))}</InboxSectionGrid>
  }

  return (
    <WorkItemEditingProvider editor={data.workItemEditor}>
      <TeamGroupFrame
        team={team}
        showHeading={showHeading}
        collapsed={collapsed}
        onCollapsedChange={onCollapsedChange}
        summary={summary}
        actions={folded ? <Button size="small" variant="text" onClick={() => setShowWhenClear(true)}>Show sections</Button> : undefined}
      >
        {body}
      </TeamGroupFrame>
    </WorkItemEditingProvider>
  )
}
