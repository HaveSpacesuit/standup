import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Alert, Box, Button, CircularProgress, IconButton, LinearProgress, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgCalendar from '@stratakit/icons/calendar.svg'
import svgRows from '@stratakit/icons/table-rows-comfortable.svg'
import svgScriptStatus from '@stratakit/icons/script-status.svg'
import svgSettings from '@stratakit/icons/settings.svg'
import svgCloudSync from '@stratakit/icons/cloud-sync.svg'
import { AdoHttpClient } from '../../../ado/httpClient'
import { pipelineRunStatusLabel } from '../../../ado/pipelineRunsApi'
import { PageToolbar } from '../components/PageToolbar'
import { visuallyHiddenSx } from '../components/developmentCardDisplay'
import { PipelineCalendar } from '../components/PipelineCalendar'
import { PipelineOptionsDialog } from '../components/PipelineOptionsDialog'
import { PipelineRunsSection } from '../components/PipelineRunsSection'
import { QuickFilterField } from '../components/QuickFilterField'
import { SyncStatus } from '../components/SyncStatus'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { usePipelineRuns } from '../hooks/usePipelineRuns'
import { useRememberedView } from '../hooks/useRememberedView'
import { DEFAULT_AUTO_REFRESH, type AutoRefreshOptions } from '../utils/autoRefresh'
import { normalizeQuickFilterText } from '../utils/boardFilters'
import { startOfLocalDay } from '../utils/dateOnly'
import { pipelineCalendarWindow } from '../utils/pipelineCalendar'
import type { PipelineFailure } from '../../../ado/pipelineFailureApi'
import { DEFAULT_TEST_LOOKBACK_DAYS, loadPipelineHistoryDays, loadRunWatches, savePipelineOptions, type TestPipeline } from '../utils/testPipelines'

const VIEWS = ['runs', 'calendar'] as const

function CalendarLoadingStatus({ loading }: { loading: boolean }) {
  const region = useRef<HTMLDivElement>(null)
  const alternate = useRef(false)
  useEffect(() => {
    if (!region.current) return
    // Populate the mounted live region; VoiceOver skips identical repeat announcements.
    region.current.textContent = loading ? `Loading pipeline calendar history…${alternate.current ? '\u00a0' : ''}` : ''
    if (loading) alternate.current = !alternate.current
  }, [loading])
  return <Box ref={region} role="status" sx={visuallyHiddenSx} />
}

type Props = {
  pat: string | null
  defaultOrg: string
  defaultProject: string
  quickFilterInputRef: RefObject<HTMLInputElement | null>
  autoRefresh?: AutoRefreshOptions
  isActive?: boolean
  rememberLastView?: boolean
}

export function PipelinesPage({ pat, defaultOrg, defaultProject, quickFilterInputRef, autoRefresh = DEFAULT_AUTO_REFRESH, isActive = true, rememberLastView = false }: Props) {
  const [view, setView] = useRememberedView('pipelines', VIEWS, rememberLastView)
  const [settings, setSettings] = useState(() => {
    try {
      return { watches: loadRunWatches(), error: null }
    } catch (cause) {
      return { watches: [] as TestPipeline[], error: cause instanceof Error ? cause.message : String(cause) }
    }
  })
  const [lookback, setLookback] = useState(() => {
    try {
      return { days: loadPipelineHistoryDays(), error: null }
    } catch (cause) {
      return { days: DEFAULT_TEST_LOOKBACK_DAYS, error: cause instanceof Error ? cause.message : String(cause) }
    }
  })
  const [editing, setEditing] = useState(false)
  const [filter, setFilter] = useState('')
  const [refreshRequest, setRefreshRequest] = useState({ nonce: 0, showCalendarLoading: false })
  const refresh = useCallback((showCalendarLoading = false) => {
    setRefreshRequest(({ nonce }) => ({ nonce: nonce + 1, showCalendarLoading }))
  }, [])
  const { client, cache } = useMemo(() => ({ client: pat ? new AdoHttpClient(pat) : null, cache: new Map<string, PipelineFailure[]>() }), [pat])
  const today = startOfLocalDay(Date.now())
  const range = useMemo(() => pipelineCalendarWindow(lookback.days, today), [lookback.days, today])
  const recent = usePipelineRuns(client, settings.watches, refreshRequest, view === 'runs')
  const calendar = usePipelineRuns(client, settings.watches, refreshRequest, view === 'calendar' && !lookback.error, range)
  const { histories, sourceKey, checkedAt, loading } = view === 'runs' ? recent : calendar
  const visible = useMemo(() => {
    if (!histories) return undefined
    const query = normalizeQuickFilterText(filter)
    if (!query) return histories
    return histories.filter(({ watch, runs, error }) => {
      const latest = runs.at(-1)
      const source = `${watch.orgName}/${watch.projectName} · ${watch.kind === 'build' ? 'Build' : `Release / ${watch.stageName}`}`
      const status = latest ? pipelineRunStatusLabel(latest) : error ? 'Unknown' : 'No result yet'
      return [watch.shortName ?? '', watch.name, source, status, error ? 'Could not check' : ''].some((text) => text.toLowerCase().includes(query))
    })
  }, [histories, filter])
  const canLoad = Boolean(client && settings.watches.length)
  useAutoRefresh({ options: autoRefresh, active: isActive && canLoad, scope: `${view}:${sourceKey}`, syncedAt: checkedAt, isLoading: loading, onRefresh: refresh })
  useEffect(() => {
    if (!isActive || view !== 'calendar' || !canLoad) return
    const timer = window.setTimeout(refresh, Math.max(0, range.end - Date.now()))
    return () => window.clearTimeout(timer)
  }, [range, view, isActive, canLoad, refresh])

  const save = (watches: TestPipeline[], days: number) => {
    const changedWatches = JSON.stringify(watches) !== JSON.stringify(settings.watches)
    const changedDays = days !== lookback.days || Boolean(lookback.error)
    savePipelineOptions({ watches: changedWatches ? watches : undefined, days: changedDays ? days : undefined })
    if (changedWatches) setSettings({ watches, error: null })
    if (changedDays) setLookback({ days, error: null })
  }

  return (
    <>
      <PageToolbar iconHref={svgScriptStatus} title="Pipelines" isPageTitle wrap>
        <Box component="search" sx={{ display: 'flex', flex: '1 1 auto', minWidth: 90, maxWidth: 320 }}>
          <QuickFilterField label="Quick filter pipelines" value={filter} onChange={setFilter} onClear={() => setFilter('')}
            inputRef={quickFilterInputRef} disabled={!canLoad}
            resultStatus={histories && visible ? `${visible.length} of ${histories.length} pipelines` : ''} />
        </Box>
        <Box sx={{ flex: 1 }} />
        {canLoad && <ToggleButtonGroup size="small" exclusive value={view} aria-label="Pipelines view"
          onChange={(_, next: (typeof VIEWS)[number] | null) => { if (next) setView(next) }}>
          <ToggleButton value="runs" render={<Button size="small" startIcon={<Icon href={svgRows} />} />}>Runs</ToggleButton>
          <ToggleButton value="calendar" render={<Button size="small" startIcon={<Icon href={svgCalendar} />} />}>Calendar</ToggleButton>
        </ToggleButtonGroup>}
        <IconButton label="Pipeline options" size="small" onClick={() => setEditing(true)}><Icon href={svgSettings} /></IconButton>
        <SyncStatus syncedAt={histories?.some((h) => h.error) ? null : checkedAt} isLoading={loading} />
        <IconButton label="Refresh" size="small" aria-busy={loading || undefined} disabled={loading || !canLoad} onClick={() => refresh(view === 'calendar')}>
          {loading ? <CircularProgress size={16} aria-hidden="true" /> : <Icon href={svgCloudSync} />}
        </IconButton>
      </PageToolbar>
      <Box component="main" sx={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'auto', p: 2 }}>
        {settings.error && <Alert severity="error">{settings.error}</Alert>}
        {lookback.error && <Alert severity="error">Calendar history: {lookback.error} Set a valid history window in Pipeline options.</Alert>}
        {!pat && <Alert severity="info">Add an Azure DevOps PAT with Build (Read) or Release (Read) access in Settings.</Alert>}
        {!settings.error && !settings.watches.length && <Typography variant="body-md" color="text.secondary">
          Add a build pipeline or a release stage in Pipeline options to watch its runs.
        </Typography>}
        <CalendarLoadingStatus loading={view === 'calendar' && loading} />
        {view === 'runs' && loading && <LinearProgress aria-label="Loading pipeline runs" />}
        {client && visible && view === 'runs' && visible.length > 0 && <PipelineRunsSection histories={visible} client={client} isActive={isActive} />}
        {client && visible && view === 'calendar' && !lookback.error && <PipelineCalendar histories={visible} range={range} historyDays={lookback.days}
          client={client} cache={cache} isActive={isActive} loading={loading} onRetry={calendar.retryWatch} />}
        {visible?.length === 0 && !loading && <Typography role="status" variant="body-sm" color="text.secondary">No pipelines match the quick filter. Clear it to see all pipelines.</Typography>}
      </Box>
      {editing && isActive && <PipelineOptionsDialog watches={settings.watches} pat={pat} defaultOrg={defaultOrg} defaultProject={defaultProject}
        historyDays={lookback.days} onSave={save} onClose={() => setEditing(false)} />}
    </>
  )
}
