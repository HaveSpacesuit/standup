import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Box, CircularProgress, Typography } from '@mui/material'
import { AdoHttpClient } from '../../../ado/httpClient'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { useClearSections } from '../hooks/useClearSections'
import { useInboxGroupStatus } from '../hooks/useInboxGroupStatus'
import { usePipelineRuns } from '../hooks/usePipelineRuns'
import { useTestHealthInbox } from '../hooks/useTestHealthInbox'
import { getFailedPipelineEntries, getTestAlertEntries } from '../utils/inboxEntries'
import type { InboxTestAlertSelection, SharedInboxSourceId } from '../utils/inboxPreferences'
import { loadRunWatches, type TestPipeline } from '../utils/testPipelines'
import { InboxPipelineRow, InboxTestRow } from './InboxSourceRows'
import { createInboxSectionBuilder, type InboxSectionModel } from './inboxSectionBuilder'
import { InboxSectionGrid } from './InboxSectionGrid'
import type { InboxGroupCommon } from './InboxTeamGroup'
import { TERTIARY_TEXT_COLOR } from './developmentCardDisplay'

/** The group's id in the page's list of statuses. */
export const INBOX_SHARED_GROUP_ID = 'shared'

export type InboxSharedGroupProps = InboxGroupCommon & {
  /** The shared sources that are on, in the order the page lists them. */
  sources: readonly SharedInboxSourceId[]
  /** Teams are listed too, so these sections are introduced as belonging to none of them. */
  showHeading: boolean
  pat: string | null
  testAlerts: InboxTestAlertSelection
}

function readPipelineWatches(): { watches: TestPipeline[]; error: string | null } {
  try {
    return { watches: loadRunWatches(), error: null }
  } catch (cause) {
    return { watches: [], error: cause instanceof Error ? cause.message : String(cause) }
  }
}

/** Pipelines and Test alerts, which are set up for the whole app rather than for a team, so they are listed once. */
export function InboxSharedGroup({
  sources,
  showHeading,
  pat,
  testAlerts,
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
}: InboxSharedGroupProps) {
  const canLoad = queryEngine !== null
  const pipelinesOn = sources.includes('pipelines')
  const testsOn = sources.includes('tests')
  const [pipelineNonce, setPipelineNonce] = useState(0)
  const [testNonce, setTestNonce] = useState(0)

  // The runs of the pipelines Pipelines watches; the watch list is read as the group appears.
  const pipelineWatches = useMemo(() => (pipelinesOn ? readPipelineWatches() : { watches: [], error: null }), [pipelinesOn])
  const client = useMemo(() => (pat ? new AdoHttpClient(pat) : null), [pat])
  const pipelineRuns = usePipelineRuns(
    canLoad && pipelinesOn ? client : null,
    pipelineWatches.watches,
    { nonce: pipelineNonce, showCalendarLoading: false },
    pipelinesOn,
  )
  // The pipelines on Tests are read only while Test alerts is on; each is measured against its own usual results.
  const testHealth = useTestHealthInbox({ client: canLoad ? client : null, enabled: testsOn, reloadNonce: testNonce })

  const handledRefresh = useRef(refreshNonce)
  useEffect(() => {
    if (refreshNonce === handledRefresh.current) return
    handledRefresh.current = refreshNonce
    setPipelineNonce((current) => current + 1)
    setTestNonce((current) => current + 1)
  }, [refreshNonce])

  useAutoRefresh({
    options: autoRefresh,
    active: canLoad && pipelinesOn,
    scope: `inbox-pipelines:${pipelineRuns.sourceKey}`,
    syncedAt: pipelineRuns.checkedAt,
    isLoading: pipelineRuns.loading,
    onRefresh: () => setPipelineNonce((current) => current + 1),
  })
  useAutoRefresh({
    options: autoRefresh,
    active: canLoad && testsOn,
    scope: 'inbox-tests',
    syncedAt: testHealth.checkedAt,
    isLoading: testHealth.loading,
    onRefresh: () => setTestNonce((current) => current + 1),
  })

  const loading = pipelineRuns.loading || testHealth.loading
  // Their reads are not the page's sync time, which follows the teams' own data.
  useInboxGroupStatus(INBOX_SHARED_GROUP_ID, loading, null, onStatusChange)

  const pipelineEntries = useMemo(() => getFailedPipelineEntries(pipelineRuns.histories, Date.now()), [pipelineRuns.histories])
  const testEntries = useMemo(() => getTestAlertEntries(testHealth.alerts, testAlerts), [testHealth.alerts, testAlerts])
  // Snoozes end between reads, so the clock is read once per change of what is listed.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const now = useMemo(() => Date.now(), [hidden, pipelineEntries, testEntries])

  const pipelineRefresh = { busy: pipelineRuns.loading, onRefresh: () => setPipelineNonce((current) => current + 1) }
  const testRefresh = { busy: testHealth.loading, onRefresh: () => setTestNonce((current) => current + 1) }
  const section = createInboxSectionBuilder({ hidden, filter, now, limit, headingLevel: showHeading ? 'h3' : 'h2', onRestoreHidden })
  const buildSection = (id: SharedInboxSourceId): InboxSectionModel => {
    if (id === 'pipelines') {
      return section(id, pipelineEntries, {
        loading: pipelineRuns.loading && pipelineEntries.length === 0,
        error: pipelineWatches.error ?? (pipelineRuns.histories
          ?.filter((history) => history.error)
          .map(({ watch, error }) => `${watch.shortName ?? watch.name}: ${error}`)
          .join(' ') || null),
        notSetUp: pipelineWatches.watches.length === 0 ? 'No pipelines are watched.' : undefined,
        refreshing: pipelineRefresh.busy,
        onRefresh: pipelineRefresh.onRefresh,
        renderEntry: (entry) => <InboxPipelineRow key={entry.key} entry={entry} refresh={pipelineRefresh} onHide={onHide} />,
      })
    }
    return section(id, testEntries, {
      loading: testHealth.loading && testEntries.length === 0,
      error: testHealth.error,
      notSetUp: testHealth.configured === 0 ? 'No test pipelines are chosen.' : undefined,
      refreshing: testRefresh.busy,
      onRefresh: testRefresh.onRefresh,
      renderEntry: (entry) => <InboxTestRow key={entry.key} entry={entry} refresh={testRefresh} onHide={onHide} />,
    })
  }
  const sections = sources.map(buildSection)
  const clear = useClearSections(sections)
  if (sections.length === 0) return null

  const grid: ReactNode = <InboxSectionGrid layout={layout}>{sections.map((model) => model.render(clear.has(model.id)))}</InboxSectionGrid>
  if (!showHeading) return grid

  const total = sections.reduce((sum, model) => sum + model.count, 0)
  return (
    <Box component="section" aria-label="All teams" data-inbox-team={INBOX_SHARED_GROUP_ID} sx={{ display: 'grid', gap: 1.5, alignContent: 'start' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 32 }}>
        <Typography variant="headline-sm" render={<h2 />} sx={{ fontWeight: 700, m: 0 }}>All teams</Typography>
        <Typography variant="body-sm" component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, color: TERTIARY_TEXT_COLOR }}>
          {loading ? <CircularProgress size={14} aria-label="Updating pipelines and tests" /> : `${total} ${total === 1 ? 'item' : 'items'}`}
        </Typography>
      </Box>
      {grid}
    </Box>
  )
}
