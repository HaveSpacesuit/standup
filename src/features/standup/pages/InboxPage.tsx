import { useCallback, useMemo, useState, type RefObject } from 'react'
import { Alert, Box, Button, CircularProgress, IconButton, Snackbar, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgCloudSync from '@stratakit/icons/cloud-sync.svg'
import svgGrid from '@stratakit/icons/grid.svg'
import svgInbox from '@stratakit/icons/inbox.svg'
import svgList from '@stratakit/icons/list.svg'
import svgSettings from '@stratakit/icons/settings.svg'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { AutoRefreshOptions } from '../utils/autoRefresh'
import { InboxCustomizeDialog } from '../components/InboxCustomizeDialog'
import { InboxIntroPanel, InboxMoreSourcesPanel } from '../components/InboxPanels'
import type { InboxHideAction } from '../components/InboxSection'
import { InboxSharedGroup, INBOX_SHARED_GROUP_ID } from '../components/InboxSharedGroup'
import { InboxTeamGroup, type InboxTeamGroupProps } from '../components/InboxTeamGroup'
import { PageToolbar } from '../components/PageToolbar'
import { PatMissingNotice } from '../components/PatMissingNotice'
import { QuickFilterField } from '../components/QuickFilterField'
import { SyncStatus } from '../components/SyncStatus'
import { TeamConfigurationEmptyState } from '../components/TeamConfigurationEmptyState'
import { TeamToolbarControls, type TeamOption } from '../components/TeamToolbarControls'
import { useInboxHidden } from '../hooks/useInboxPreferences'
import type { InboxGroupStatus, InboxStatusReporter } from '../hooks/useInboxGroupStatus'
import {
  getIncludedTeamIds,
  getSharedInboxSources,
  getTeamInboxSources,
  hideInboxItem,
  INBOX_LAYOUTS,
  INBOX_SOURCE_IDS,
  isSharedInboxSource,
  restoreInboxItem,
  setInboxIncludedTeams,
  setInboxTeamCollapsed,
  snoozeUntil,
  turnOnInboxSource,
  type InboxLayout,
  type InboxPreferences,
  type InboxSourceId,
} from '../utils/inboxPreferences'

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
  /** The team the rest of the app has selected; the Inbox lists it until other teams are picked. */
  selectedTeamId: string
  onTeamChange: (value: string) => void
  teamManagementUrl: string
  preferences: InboxPreferences
  onPreferencesChange: (update: (current: InboxPreferences) => InboxPreferences) => void
  onResetPreferences: () => void
  /** The same setting as Settings > Display: open on the Inbox whatever page was last used. */
  startOnInbox: boolean
  onStartOnInboxChange: (value: boolean) => void
  /** What each listed team's sections read, which the Inbox loads itself for every team it lists. */
  tagRulesByTeam: InboxTeamGroupProps['tagRulesByTeam']
  assignmentOptionsByTeam: InboxTeamGroupProps['assignmentOptionsByTeam']
  assignmentCardHighlightOptions?: InboxTeamGroupProps['assignmentCardHighlightOptions']
  triageSettingsByTeam: InboxTeamGroupProps['triageSettingsByTeam']
  /** Reads the runs of the pipelines Pipelines watches. */
  pat: string | null
}

type Toast = { keys: string[]; message: string }

export function InboxPage({
  patConfigured,
  queryEngine,
  autoRefresh,
  quickFilterInputRef,
  teamOptions,
  selectedTeamId,
  onTeamChange,
  teamManagementUrl,
  preferences,
  onPreferencesChange,
  onResetPreferences,
  startOnInbox,
  onStartOnInboxChange,
  tagRulesByTeam,
  assignmentOptionsByTeam,
  assignmentCardHighlightOptions,
  triageSettingsByTeam,
  pat,
}: InboxPageProps) {
  const [filter, setFilter] = useState('')
  const [customizeOpen, setCustomizeOpen] = useState(false)
  const [toast, setToast] = useState<Toast | null>(null)
  const { hidden, update: updateHidden } = useInboxHidden()

  const allTeamIds = useMemo(() => teamOptions.map((team) => team.id), [teamOptions])
  const includedTeamIds = useMemo(
    () => getIncludedTeamIds(preferences, allTeamIds, selectedTeamId),
    [preferences, allTeamIds, selectedTeamId],
  )
  const includedTeams = useMemo(() => teamOptions.filter((team) => includedTeamIds.includes(team.id)), [teamOptions, includedTeamIds])
  const showHeading = includedTeams.length > 1
  const canLoad = patConfigured && queryEngine !== null && includedTeams.length > 0

  const sharedSources = useMemo(() => getSharedInboxSources(preferences), [preferences])
  const teamSources = useMemo(
    () => includedTeams.map((team) => ({ team, sources: getTeamInboxSources(preferences, team.id) })),
    [includedTeams, preferences],
  )
  const hasTeamSources = teamSources.some((entry) => entry.sources.length > 0)
  const anythingOn = hasTeamSources || sharedSources.length > 0
  // A team source counts as off when no listed team shows it.
  const offSources = INBOX_SOURCE_IDS.filter((id) => (isSharedInboxSource(id)
    ? !sharedSources.includes(id)
    : !teamSources.some((entry) => entry.sources.includes(id))))

  // Every group reports how it is doing, so the toolbar can show one sync time and one refresh button.
  const [statuses, setStatuses] = useState<Record<string, InboxGroupStatus>>({})
  const reportStatus = useCallback<InboxStatusReporter>((groupId, status) => {
    setStatuses((current) => {
      const existing = current[groupId]
      if (!status) {
        if (!existing) return current
        const next = { ...current }
        delete next[groupId]
        return next
      }
      if (existing && existing.loading === status.loading && existing.syncedAt === status.syncedAt) return current
      return { ...current, [groupId]: status }
    })
  }, [])
  const statusList = Object.values(statuses)
  const loading = statusList.some((status) => status.loading)
  // The oldest read, since that is how stale the page may be.
  const syncedAt = statusList.reduce<number | null>(
    (oldest, status) => (status.syncedAt === null ? oldest : oldest === null ? status.syncedAt : Math.min(oldest, status.syncedAt)),
    null,
  )

  const [refreshNonce, setRefreshNonce] = useState(0)
  const refresh = useCallback(() => setRefreshNonce((current) => current + 1), [])

  const hideEntry = useCallback((entry: { key: string; signature: string }, action: InboxHideAction) => {
    const at = Date.now()
    const until = action === 'snooze-day' ? snoozeUntil(at, 1) : action === 'snooze-week' ? snoozeUntil(at, 7) : undefined
    updateHidden((current) => hideInboxItem(current, entry.key, entry.signature, at, until))
    setToast({ keys: [entry.key], message: HIDE_MESSAGES[action] })
  }, [updateHidden])
  const restoreEntries = useCallback((keys: readonly string[]) => {
    updateHidden((current) => keys.reduce((next, key) => restoreInboxItem(next, key), current))
  }, [updateHidden])
  const openTeamPage = useCallback((teamId: string) => {
    if (teamId !== selectedTeamId) onTeamChange(teamId)
  }, [selectedTeamId, onTeamChange])

  const groupProps = {
    queryEngine: canLoad ? queryEngine : null,
    autoRefresh,
    hidden,
    filter,
    limit: preferences.perSection,
    layout: preferences.layout,
    refreshNonce,
    onHide: hideEntry,
    onRestoreHidden: restoreEntries,
    onStatusChange: reportStatus,
  }

  const showIntro = !preferences.introDismissed
  const showMoreSources = preferences.suggestMore && offSources.length > 0 && anythingOn
  const turnOnSource = (id: InboxSourceId) => onPreferencesChange((current) => turnOnInboxSource(current, id, includedTeamIds))

  let content
  if (includedTeams.length === 0) {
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
        {!anythingOn ? (
          <Alert severity="info" action={<Button size="small" onClick={() => setCustomizeOpen(true)}>Customize</Button>}>
            No sources are turned on. Choose what the Inbox gathers in Customize.
          </Alert>
        ) : (
          <Box sx={{ display: 'grid', gap: showHeading ? 3 : 2 }}>
            {teamSources.map(({ team, sources }) => (showHeading || sources.length > 0 ? (
              <InboxTeamGroup
                key={team.id}
                {...groupProps}
                team={team}
                sources={sources}
                showHeading={showHeading}
                collapsed={preferences.collapsedTeams.includes(team.id)}
                onCollapsedChange={(collapsed) => onPreferencesChange((current) => setInboxTeamCollapsed(current, team.id, collapsed))}
                onOpenTeamPage={openTeamPage}
                tagRulesByTeam={tagRulesByTeam}
                assignmentOptionsByTeam={assignmentOptionsByTeam}
                assignmentCardHighlightOptions={assignmentCardHighlightOptions}
                triageSettingsByTeam={triageSettingsByTeam}
              />
            ) : null))}
            {sharedSources.length > 0 ? (
              <InboxSharedGroup
                key={INBOX_SHARED_GROUP_ID}
                {...groupProps}
                sources={sharedSources}
                showHeading={showHeading}
                pat={pat}
                testAlerts={preferences.testAlerts}
              />
            ) : null}
          </Box>
        )}
        {showMoreSources ? (
          <InboxMoreSourcesPanel
            sources={offSources}
            onEnable={turnOnSource}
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
          multiple={teamOptions.length > 1
            ? {
              selectedIds: includedTeamIds,
              onChange: (teamIds) => onPreferencesChange((current) => setInboxIncludedTeams(current, allTeamIds, teamIds)),
            }
            : undefined}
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
        teamOptions={teamOptions}
        includedTeamIds={includedTeamIds}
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
