import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  IconButton,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgCalendar from '@stratakit/icons/calendar.svg'
import svgCloudSync from '@stratakit/icons/cloud-sync.svg'
import svgHistory from '@stratakit/icons/history.svg'
import svgSettings from '@stratakit/icons/settings.svg'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { TeamMember } from '../../../ado/types'
import type { TagRule } from '../../../ado/workItemStatus'
import type { TeamProfile } from '../../../appSettings'
import { PageToolbar } from '../components/PageToolbar'
import { QuickFilterField } from '../components/QuickFilterField'
import { SprintCalendarDialog } from '../components/SprintCalendarDialog'
import { SprintHistoryView } from '../components/SprintHistoryView'
import { CommitmentExplanationDialog, FillCommitmentDialog, PlanningDevelopersDialog, ScheduledWorkDialog } from '../components/SprintPlanningDialogs'
import { SprintPlanningLoadingState } from '../components/SprintPlanningLoadingState'
import {
  HISTORY_FACETS,
  OTHER_DEVELOPERS,
  matchesHistoryFacet,
  memberKey,
  plural,
  selectScheduledItems,
  sortHistoryItems,
  type HistoryFacet,
  type WorkSelection,
} from '../components/sprintPlanningDisplay'
import { SprintPlanView } from '../components/SprintPlanView'
import { SyncStatus } from '../components/SyncStatus'
import { TeamToolbarControls } from '../components/TeamToolbarControls'
import { useSprintPlanningData } from '../hooks/useSprintPlanningData'
import { useSprintPlanningExclusions } from '../hooks/useSprintPlanningExclusions'
import type { QaOptions } from '../utils/qaOptions'
import { filterRetrospectiveItems, scopeChangeDay, type ScopeChange } from '../utils/retrospectiveDisplay'
import { projectCarryOver } from '../utils/sprintCarryOver'
import { createHeadStartEstimator } from '../utils/sprintHeadStart'
import {
  createMemberLookup,
  getSprintSignal,
  getSprintWeekdays,
  measureDeveloperHistory,
  planSprint,
  resolveItemDeveloper,
  summarizeBaseline,
  type SprintPlan,
} from '../utils/sprintPlanning'
import type { RetrospectiveItem } from '../utils/sprintRetrospective'

type Props = {
  patConfigured: boolean
  queryEngine: AdoQueryEngine | null
  teamOptions: TeamProfile[]
  selectedTeamId: string
  onTeamChange: (teamId: string) => void
  teamManagementUrl: string
  /** The Development board's work item types; empty means every type. */
  workItemTypes: string[]
  tagRules: TagRule[]
  /** Testers and testing states, to credit work to the last developer before hand-off. */
  qaOptions: Pick<QaOptions, 'testers' | 'stateGroups'>
  quickFilterInputRef: RefObject<HTMLInputElement | null>
}

type View = 'plan' | 'history'
type Dialog = { kind: 'explain' } | { kind: 'work'; selection: WorkSelection } | { kind: 'fill'; plan: SprintPlan } | { kind: 'calendar' } | { kind: 'developers' }

const byName = (a: TeamMember, b: TeamMember) => a.displayName.localeCompare(b.displayName)

/**
 * Plans the next sprint from the team's own history: expected delivery from each developer's recent pace and days off,
 * a kickoff commitment from how much of past kickoff plans got done, and where there's room. Only Head start looks
 * further back than the sprints shown in History.
 */
export function SprintPlanningPage({ patConfigured, queryEngine, teamOptions, selectedTeamId, onTeamChange, teamManagementUrl, workItemTypes, tagRules, qaOptions, quickFilterInputRef }: Props) {
  const team = teamOptions.find((option) => option.id === selectedTeamId)
  const [view, setView] = useState<View>('plan')
  const [targetPath, setTargetPath] = useState<string | null>(null)
  const [historyPath, setHistoryPath] = useState<string | null>(null)
  const [activeFacet, setActiveFacet] = useState<HistoryFacet | null>(null)
  const [scopeFilter, setScopeFilter] = useState<ScopeChange | null>(null)
  const [developerFilter, setDeveloperFilter] = useState('')
  const [filter, setFilter] = useState('')
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const historyDetailRef = useRef<HTMLElement>(null)
  const headStartReturnRef = useRef<HTMLButtonElement>(null)
  const restoreHeadStartFocus = useCallback(() => {
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) headStartReturnRef.current?.focus()
    })
  }, [])
  // A history result can move the focused button from the explanation to the legend.
  const trackHeadStartButton = useCallback((button: HTMLButtonElement | null) => {
    if (!button && document.activeElement === headStartReturnRef.current) restoreHeadStartFocus()
    headStartReturnRef.current = button
  }, [restoreHeadStartFocus])

  const data = useSprintPlanningData({ queryEngine, team, patConfigured, workItemTypes, qaOptions, targetPath })
  const { target, members, testers, baselineEntries, headStartHistory, loadHeadStartHistory } = data
  const exclusions = useSprintPlanningExclusions(selectedTeamId, target)

  const memberFor = useMemo(() => createMemberLookup(members), [members])
  const testerSet = useMemo(() => new Set(testers?.testers ?? []), [testers])
  const isTester = useCallback((member: TeamMember) => testerSet.has(member), [testerSet])
  const developers = useMemo(() => members.filter((member) => !testerSet.has(member)).sort(byName), [members, testerSet])
  const excluded = useMemo(() => new Set(developers.filter((member) => exclusions.ids.has(memberKey(member)))), [developers, exclusions.ids])
  const developerOf = useCallback((item: RetrospectiveItem) => resolveItemDeveloper(item, memberFor, isTester), [memberFor, isTester])
  const developerName = useCallback((item: RetrospectiveItem) => developerOf(item).name, [developerOf])

  const readyBaseline = useMemo(
    () => baselineEntries.flatMap(({ sprint, entry }) => entry?.status === 'ready'
      ? [{ retrospective: entry.retrospective, daysOff: data.daysOff?.byPath.get(sprint.path) ?? null }] : []),
    [baselineEntries, data.daysOff],
  )
  const failedSprints = useMemo(() => baselineEntries.filter(({ entry }) => entry?.status === 'error').map(({ sprint }) => sprint.name), [baselineEntries])
  const partialSprints = readyBaseline.filter(({ retrospective }) => retrospective.unreadItemIds.length).map(({ retrospective }) => retrospective.sprint.name)
  const summary = useMemo(() => summarizeBaseline(readyBaseline.map(({ retrospective }) => getSprintSignal(retrospective))), [readyBaseline])
  const histories = useMemo(
    () => testers && data.baselineComplete ? measureDeveloperHistory(readyBaseline, developers, (item) => developerOf(item).member) : null,
    [testers, data.baselineComplete, readyBaseline, developers, developerOf],
  )
  const estimateHeadStart = useMemo(() => {
    if (!histories || !data.statesByType || !data.daysOff || target?.timeFrame !== 'future') return undefined
    return createHeadStartEstimator({
      baseline: headStartHistory ? readyBaseline.concat(headStartHistory.sprints) : readyBaseline,
      historyPending: loadHeadStartHistory !== null,
      developers, developerOf: (item) => developerOf(item).member,
      statesByType: data.statesByType, testingStates: data.testingStates ?? [], tagRules,
    })
  }, [histories, data.statesByType, data.daysOff, target?.timeFrame, readyBaseline, headStartHistory, loadHeadStartHistory, developers, developerOf, data.testingStates, tagRules])
  const scheduledValue = data.scheduled?.status === 'ready' ? data.scheduled.value : null
  const carryOver = useMemo(() => {
    if (!data.forecastSource || !data.forecastItems || !scheduledValue || !histories || !data.daysOff) return null
    if (data.forecastSource.status === 'error') return { status: 'unavailable' as const, reason: data.forecastSource.message }
    const source = data.forecastSource.retrospective
    return projectCarryOver({
      source, current: data.forecastItems, daysOff: data.daysOff.byPath.get(source.sprint.path) ?? null,
      baseline: readyBaseline, members, memberFor, isTester, testingStates: data.testingStates ?? [], tagRules,
      now: new Date(scheduledValue.syncedAt),
    })
  }, [data.forecastSource, data.forecastItems, data.daysOff, data.testingStates, scheduledValue, histories, readyBaseline, members, memberFor, isTester, tagRules])
  const plan = useMemo(() => {
    if (!histories || !target || !scheduledValue || data.targetDaysOff === undefined) return null
    return planSprint({
      developers,
      excluded,
      histories,
      sprint: target,
      daysOff: data.targetDaysOff,
      commitmentRate: summary.commitmentRate ?? 1,
      scheduled: scheduledValue.items,
      estimateHeadStart,
      carryOver,
      memberFor,
    })
  }, [histories, target, scheduledValue, estimateHeadStart, carryOver, data.targetDaysOff, developers, excluded, summary.commitmentRate, memberFor])
  const checkingHeadStart = view === 'plan' && plan?.headStart?.reason === 'loading'
  useEffect(() => {
    if (checkingHeadStart) return loadHeadStartHistory?.()
  }, [checkingHeadStart, loadHeadStartHistory])

  const teamDaysOff = useMemo(() => {
    if (!target || !data.targetDaysOff) return null
    const off = new Set(data.targetDaysOff.teamDays)
    return getSprintWeekdays(target).filter((day) => off.has(day)).length
  }, [target, data.targetDaysOff])

  // History: one baseline sprint, its items narrowed by the developer filter and quick filter.
  const readyHistory = baselineEntries.flatMap(({ sprint, entry }) => entry?.status === 'ready' ? [{ sprint, retrospective: entry.retrospective }] : [])
  const selectedHistory = readyHistory.find(({ sprint }) => sprint.path === historyPath) ?? readyHistory[0] ?? null
  const selectedChange = selectedHistory?.sprint.path === historyPath ? scopeFilter : null
  const sortedItems = useMemo(() => sortHistoryItems(selectedHistory?.retrospective.items ?? []), [selectedHistory?.retrospective])
  const historyItems = useMemo(() => {
    const items = sortedItems.filter((item) => {
      if (selectedChange && scopeChangeDay(item, selectedChange.kind) !== selectedChange.day) return false
      if (!developerFilter) return true
      const member = developerOf(item).member
      return developerFilter === OTHER_DEVELOPERS ? !member : member !== undefined && memberKey(member) === developerFilter
    })
    return filterRetrospectiveItems(items, filter, developerName)
  }, [sortedItems, selectedChange, developerFilter, developerOf, filter, developerName])
  const facetCounts = useMemo(
    () => Object.fromEntries(HISTORY_FACETS.map((facet) => [facet.key, historyItems.filter((item) => matchesHistoryFacet(item, facet.key)).length])) as Record<HistoryFacet, number>,
    [historyItems],
  )
  const historyDevelopers = useMemo(() => {
    const credited = new Set(sortedItems.flatMap((item) => developerOf(item).member ?? []))
    return [...credited].sort(byName)
  }, [sortedItems, developerOf])

  // Another team or scope starts over.
  const typesKey = workItemTypes.join('|')
  useEffect(() => {
    setTargetPath(null)
    setHistoryPath(null)
    setActiveFacet(null)
    setScopeFilter(null)
    setDeveloperFilter('')
    setDialog(null)
  }, [selectedTeamId, typesKey])

  const selectHistory = (path: string) => {
    setHistoryPath(path)
    setActiveFacet(null)
    setScopeFilter(null)
    setDeveloperFilter('')
  }
  const exploreSprint = (path: string) => {
    selectHistory(path)
    setView('history')
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return
      historyDetailRef.current?.focus({ preventScroll: true })
      historyDetailRef.current?.scrollIntoView({ block: 'start' })
    })
  }
  const refresh = () => {
    if (view === 'plan') {
      data.refreshScheduled()
      data.reloadDaysOff()
    } else if (selectedHistory) {
      data.refreshSprintHistory(selectedHistory.sprint)
    }
  }

  const setupError = data.setup?.status === 'error' ? data.setup.message : null
  const loadingSetup = Boolean(team && patConfigured && queryEngine && data.setup?.status === 'loading')
  const loadingData = data.setup?.status === 'ready' && data.baselineSprints.length > 0 && (view === 'history'
    ? !data.baselineComplete || (!testers && !readyHistory.length)
    : Boolean(target) && !plan && data.scheduled?.status !== 'error')
  const showSkeleton = loadingSetup || (loadingData && (view === 'plan' || !readyHistory.length))
  const refreshing = view === 'plan' ? Boolean(target) && (data.scheduledPending || !data.daysOff) : !data.baselineComplete
  const syncedAt = view === 'plan' ? scheduledValue?.syncedAt ?? null : null
  const chooseDevelopers = target && developers.length && testers ? () => setDialog({ kind: 'developers' }) : null

  const loadingMessage = loadingSetup ? 'Loading the team’s sprints…' : !data.baselineComplete
    ? `Reading sprint history, ${data.baselineLoaded} of ${plural(data.baselineSprints.length, 'sprint')}… The first look at a sprint can take a little while.`
    : !testers ? 'Working out who tests and who develops…'
      : data.scheduled?.status !== 'ready' ? `Reading ${target?.name ?? 'the sprint'}'s scheduled work…`
        : 'Reading days off…'

  const content = () => {
    if (!teamOptions.length) return <Typography>Configure a team to plan its sprints.</Typography>
    if (!patConfigured) return <Typography>Configure an Azure DevOps PAT to plan sprints.</Typography>
    if (setupError) {
      return <Alert severity="error" role="alert" action={<Button size="small" onClick={data.retrySetup}>Retry</Button>}>The team couldn&apos;t be read. {setupError}</Alert>
    }
    if (!data.setup || showSkeleton) return null
    if (!data.baselineSprints.length) return <Typography>This team has no finished sprints with dates yet, so there&apos;s no history to plan from.</Typography>

    if (view === 'history') {
      if (!team) return null
      return (
        <>
          {failedSprints.length && data.baselineComplete ? (
            <Alert severity="warning" action={<Button size="small" onClick={data.retryFailedHistory}>Retry</Button>}>
              {plural(failedSprints.length, 'sprint')} couldn&apos;t be read and {failedSprints.length === 1 ? 'is' : 'are'} left out: {failedSprints.join(', ')}.
            </Alert>
          ) : null}
          <SprintHistoryView
            team={team}
            entries={baselineEntries}
            summary={summary}
            selected={selectedHistory}
            detailRef={historyDetailRef}
            onSelect={selectHistory}
            items={historyItems}
            totalItems={sortedItems.length}
            facetCounts={facetCounts}
            activeFacet={activeFacet}
            onFacetChange={setActiveFacet}
            scopeFilter={selectedChange}
            onScopeFilterChange={(change) => {
              if (selectedHistory) setHistoryPath(selectedHistory.sprint.path)
              setScopeFilter(change)
              setActiveFacet(null)
            }}
            developers={historyDevelopers}
            developerFilter={developerFilter}
            onDeveloperFilterChange={setDeveloperFilter}
            developerName={developerName}
            onRetry={data.refreshSprintHistory}
          />
        </>
      )
    }

    if (!target) return <Typography>This team has no current or upcoming sprint with dates to plan.</Typography>
    if (data.scheduled?.status === 'error') {
      return <Alert severity="error" role="alert" action={<Button size="small" onClick={data.refreshScheduled}>Retry</Button>}>{data.scheduled.message}</Alert>
    }
    if (!plan || !scheduledValue) return null
    return (
      <>
        {exclusions.warning ? <Alert severity="warning" role="alert">{exclusions.warning}</Alert> : null}
        {failedSprints.length ? (
          <Alert severity="warning" action={<Button size="small" onClick={data.retryFailedHistory}>Retry</Button>}>
            The forecast leaves out {plural(failedSprints.length, 'sprint')} that couldn&apos;t be read: {failedSprints.join(', ')}.
          </Alert>
        ) : null}
        {partialSprints.length ? (
          <Alert severity="warning">
            The forecast excludes work items whose history couldn&apos;t be read in {partialSprints.join(', ')}. Refresh those sprints in History to try again.
          </Alert>
        ) : null}
        {data.missingQaHistories ? (
          <Alert severity="warning">
            QA activity couldn&apos;t be read for {plural(data.missingQaHistories, 'item')}. Check the testers in QA options before relying on the forecast.
          </Alert>
        ) : null}
        {data.daysOff?.missing.length ? (
          <Alert severity="warning" role="alert" action={<Button size="small" onClick={data.reloadDaysOff}>Retry</Button>}>
            Days off couldn&apos;t be verified for {data.daysOff.missing.join(', ')}. The forecast assumes everyone works every weekday in those sprints.
          </Alert>
        ) : null}
        {plan.headStart && plan.headStart.reason !== 'availability' && headStartHistory?.skipped.length ? (
          <Alert severity="warning" role="status" action={(
            <Button size="small" onClick={() => { data.retryHeadStartHistory(); restoreHeadStartFocus() }}>Retry</Button>
          )}>
            Head start left out {headStartHistory.skipped.join(', ')}. This does not affect expected delivery.
          </Alert>
        ) : null}
        <SprintPlanView
          plan={plan}
          summary={summary}
          target={target}
          planningSprints={data.planningSprints}
          onTargetChange={setTargetPath}
          scheduled={scheduledValue}
          scheduledPending={data.scheduledPending}
          onRefreshScheduled={data.refreshScheduled}
          teamDaysOff={teamDaysOff}
          onAdjustAvailability={queryEngine ? () => setDialog({ kind: 'calendar' }) : null}
          onChooseDevelopers={chooseDevelopers}
          onShowWork={(selection) => setDialog({ kind: 'work', selection })}
          headStartReturnRef={trackHeadStartButton}
          onExplain={() => setDialog({ kind: 'explain' })}
          onFill={!workItemTypes.length || workItemTypes.some((type) => type.toLowerCase() === 'bug') ? () => setDialog({ kind: 'fill', plan }) : null}
          onExploreSprint={exploreSprint}
        />
      </>
    )
  }

  const workDialogTitle = (selection: WorkSelection) => {
    const sprintName = target?.name ?? 'the sprint'
    if (selection.kind === 'member') return `${selection.member.displayName}'s work in ${sprintName}`
    if (selection.kind === 'other') return `Unassigned and others' work in ${sprintName}`
    if (selection.kind === 'underway') return `Head start in ${sprintName}`
    return `Scheduled work in ${sprintName}`
  }

  return (
    <>
      <PageToolbar iconHref={svgCalendar} title="Sprint planning" isPageTitle wrap>
        {view === 'history' ? (
          <QuickFilterField
            label="Quick filter sprint work items"
            value={filter}
            onChange={setFilter}
            onClear={() => setFilter('')}
            inputRef={quickFilterInputRef}
            disabled={!sortedItems.length}
            resultStatus={sortedItems.length ? `${historyItems.length} of ${plural(sortedItems.length, 'work item')}` : ''}
          />
        ) : null}
        <Box sx={{ ml: 'auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 1.25, minWidth: 0 }}>
          <Typography variant="body-sm" sx={{ fontWeight: 700, whiteSpace: 'nowrap', '@container (max-width: 960px)': { display: 'none' } }}>
            View
          </Typography>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={view}
            aria-label="Sprint planning view"
            onChange={(_event, value: View | null) => { if (value) setView(value) }}
          >
            <ToggleButton value="plan" render={<Button size="small" startIcon={<Icon href={svgCalendar} />} />}>Plan</ToggleButton>
            <ToggleButton value="history" render={<Button size="small" startIcon={<Icon href={svgHistory} />} />}>History</ToggleButton>
          </ToggleButtonGroup>
          <TeamToolbarControls
            teamOptions={teamOptions}
            selectedTeamId={selectedTeamId}
            onTeamChange={onTeamChange}
            teamManagementUrl={teamManagementUrl}
          >
            {view === 'plan' ? (
              <>
                <IconButton size="small" label="Choose developers for this sprint" onClick={chooseDevelopers ?? undefined} disabled={!chooseDevelopers}>
                  <Icon href={svgSettings} />
                </IconButton>
                <SyncStatus syncedAt={syncedAt} isLoading={data.scheduledPending} />
              </>
            ) : null}
            <IconButton
              size="small"
              label={view === 'plan' ? 'Refresh scheduled work and days off' : 'Refresh this sprint\u2019s history'}
              onClick={refresh}
              disabled={view === 'plan' ? !target || refreshing : !selectedHistory || refreshing}
              aria-busy={refreshing || undefined}
            >
              {refreshing ? <CircularProgress size={16} aria-hidden="true" /> : <Icon href={svgCloudSync} />}
            </IconButton>
          </TeamToolbarControls>
        </Box>
      </PageToolbar>

      <Box sx={{ flex: 1, minHeight: 0, overflow: 'auto', p: 2, display: 'flex', flexDirection: 'column', gap: 2 }}>
        <SprintPlanningLoadingState
          view={view}
          message={loadingSetup || loadingData ? loadingMessage : null}
          progress={data.baselineComplete ? null : data.baselineLoaded / data.baselineSprints.length * 100}
          showSkeleton={showSkeleton}
        />
        {content()}
      </Box>

      {dialog?.kind === 'developers' && target ? (
        <PlanningDevelopersDialog
          sprint={target}
          developers={developers}
          excludedIds={exclusions.ids}
          onSave={exclusions.save}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'explain' && plan && target ? (
        <CommitmentExplanationDialog
          plan={plan}
          summary={summary}
          target={target}
          unforecast={plan.rows.filter((row) => row.forecast === null).map((row) => row.member)}
          failedSprints={failedSprints}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === 'work' && plan && team ? (
        <ScheduledWorkDialog
          heading={workDialogTitle(dialog.selection)}
          items={selectScheduledItems(plan, dialog.selection)}
          headStart={dialog.selection.kind === 'underway' ? plan.headStart : undefined}
          team={team}
          choices={dialog.selection.kind === 'member' ? null : { members: members.filter((member) => !excluded.has(member)), iterations: data.iterations }}
          reassignIds={plan.reassignIds}
          onClose={() => {
            setDialog(null)
            // An edit can move the Head start button or remove it along with the last item.
            if (dialog.selection.kind === 'underway') restoreHeadStartFocus()
          }}
        />
      ) : null}
      {dialog?.kind === 'fill' && team && target && queryEngine ? (
        <FillCommitmentDialog
          queryEngine={queryEngine}
          team={team}
          iterations={data.iterations}
          target={target}
          plan={dialog.plan}
          memberFor={memberFor}
          onClose={() => setDialog(null)}
          onCommitted={data.refreshScheduled}
        />
      ) : null}
      {dialog?.kind === 'calendar' && team && queryEngine && target ? (
        <SprintCalendarDialog
          onClose={() => setDialog(null)}
          onSaved={data.reloadDaysOff}
          queryEngine={queryEngine}
          team={team}
          teamOptions={teamOptions}
          iterations={data.iterations}
          initialDate={target.startDate}
        />
      ) : null}
    </>
  )
}
