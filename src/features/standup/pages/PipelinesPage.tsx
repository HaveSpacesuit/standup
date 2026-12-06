import { useMemo, useState } from 'react'
import { Alert, Box, CircularProgress, IconButton, LinearProgress, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgScriptStatus from '@stratakit/icons/script-status.svg'
import svgSettings from '@stratakit/icons/settings.svg'
import svgCloudSync from '@stratakit/icons/cloud-sync.svg'
import { AdoHttpClient } from '../../../ado/httpClient'
import { PageToolbar } from '../components/PageToolbar'
import { PipelineOptionsDialog } from '../components/PipelineOptionsDialog'
import { PipelineRunsSection } from '../components/PipelineRunsSection'
import { SyncStatus } from '../components/SyncStatus'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { usePipelineRuns } from '../hooks/usePipelineRuns'
import { DEFAULT_AUTO_REFRESH, type AutoRefreshOptions } from '../utils/autoRefresh'
import { loadRunWatches, saveRunWatches, type TestPipeline } from '../utils/testPipelines'

type Props = {
  pat: string | null
  defaultOrg: string
  defaultProject: string
  autoRefresh?: AutoRefreshOptions
  isActive?: boolean
}

export function PipelinesPage({ pat, defaultOrg, defaultProject, autoRefresh = DEFAULT_AUTO_REFRESH, isActive = true }: Props) {
  const [settings, setSettings] = useState(() => {
    try {
      return { watches: loadRunWatches(), error: null }
    } catch (cause) {
      return { watches: [] as TestPipeline[], error: cause instanceof Error ? cause.message : String(cause) }
    }
  })
  const [editing, setEditing] = useState(false)
  const [nonce, setNonce] = useState(0)
  const client = useMemo(() => pat ? new AdoHttpClient(pat) : null, [pat])
  const { histories, sourceKey, checkedAt, loading } = usePipelineRuns(client, settings.watches, nonce)
  const canLoad = Boolean(client && settings.watches.length)
  const refresh = () => setNonce((n) => n + 1)
  useAutoRefresh({ options: autoRefresh, active: isActive && canLoad, scope: sourceKey, syncedAt: checkedAt, isLoading: loading, onRefresh: refresh })

  const save = (watches: TestPipeline[]) => {
    if (JSON.stringify(watches) === JSON.stringify(settings.watches)) return
    saveRunWatches(watches)
    setSettings({ watches, error: null })
  }

  return (
    <>
      <PageToolbar iconHref={svgScriptStatus} title="Pipelines" isPageTitle wrap>
        <Box sx={{ flex: 1 }} />
        <IconButton label="Pipeline options" size="small" onClick={() => setEditing(true)}><Icon href={svgSettings} /></IconButton>
        <SyncStatus syncedAt={histories?.some((h) => h.error) ? null : checkedAt} isLoading={loading} />
        <IconButton label="Refresh" size="small" aria-busy={loading || undefined} disabled={loading || !canLoad} onClick={refresh}>
          {loading ? <CircularProgress size={16} aria-hidden="true" /> : <Icon href={svgCloudSync} />}
        </IconButton>
      </PageToolbar>
      <Box component="main" sx={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'auto', p: 2 }}>
        {settings.error && <Alert severity="error">{settings.error}</Alert>}
        {!pat && <Alert severity="info">Add an Azure DevOps PAT with Build (Read) or Release (Read) access in Settings.</Alert>}
        {!settings.error && !settings.watches.length && <Typography variant="body-md" color="text.secondary">
          Add a build pipeline or a release stage in Pipeline options to watch its runs.
        </Typography>}
        {loading && <LinearProgress aria-label="Loading pipeline runs" />}
        {client && histories && <PipelineRunsSection histories={histories} client={client} isActive={isActive} />}
      </Box>
      {editing && isActive && <PipelineOptionsDialog watches={settings.watches} pat={pat} defaultOrg={defaultOrg} defaultProject={defaultProject}
        onSave={save} onClose={() => setEditing(false)} />}
    </>
  )
}
