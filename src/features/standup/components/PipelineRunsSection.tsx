import { useEffect, useState } from 'react'
import { Alert, Box, IconButton, Link, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgDetails from '@stratakit/icons/details.svg'
import type { AdoRequestClient } from '../../../ado/httpClient'
import { OUTCOME_LABELS, RECENT_RUNS, pipelineDefinitionUrl, type PipelineRun, type RunHistory, type RunOutcome } from '../../../ado/pipelineRunsApi'
import { formatTimeAgo } from '../utils/syncStatus'
import { AppTooltip } from './AppTooltip'
import { PipelineFailureDialog } from './PipelineFailureDialog'

function resultContext(runs: PipelineRun[]): string {
  const last = runs.length - 1
  if (runs[last].outcome !== 'failed') {
    return [runs[last - 1]?.outcome === 'failed' && 'Recovered', runs[last].outcome === 'warning' && 'With warnings'].filter(Boolean).join(' · ')
  }
  let i = last
  while (i >= 0 && runs[i].outcome === 'failed') i--
  const streak = last - i
  if (streak === RECENT_RUNS) return `Last ${streak} failed`
  if (streak > 1) return `${streak} in a row`
  while (i >= 0 && runs[i].outcome !== 'failed') i--
  const passes = last - 1 - i
  return passes ? `First after ${passes} ${passes === 1 ? 'pass' : 'passes'}` : ''
}

function ResultSquare({ outcome }: { outcome: RunOutcome }) {
  const failed = outcome === 'failed'
  return <Box component="span" aria-hidden="true" sx={{
    boxSizing: 'border-box', display: 'inline-grid', placeItems: 'center', flexShrink: 0, width: 16, height: 16,
    borderRadius: 0.75, fontWeight: 700, lineHeight: 1, fontSize: 14,
    border: '1px solid', borderColor: failed ? 'var(--stratakit-color-border-critical-base)' : 'var(--stratakit-color-border-positive-base)',
    bgcolor: failed ? 'var(--stratakit-color-bg-critical-base)' : 'color-mix(in srgb, var(--stratakit-color-bg-positive-muted) 52%, var(--stratakit-color-bg-page-base))',
    color: failed ? 'var(--stratakit-color-text-neutral-emphasis)' : 'text.secondary',
  }}>{failed ? '×' : outcome === 'warning' ? '•' : ''}</Box>
}

function ResultLink({ run, name }: { run: PipelineRun; name: string }) {
  const description = `${name} · ${run.name} · ${OUTCOME_LABELS[run.outcome]} · ${new Date(run.finished).toLocaleString()}`
  return <AppTooltip title={description}>
    <Box component="a" href={run.url} target="_blank" rel="noopener noreferrer" aria-label={description}
      sx={{ display: 'inline-grid', placeItems: 'center', width: 24, height: 24, borderRadius: 1, textDecoration: 'none',
        '&:hover, &:focus-visible': { outline: '2px solid var(--stratakit-color-border-accent-base)', outlineOffset: -1, textDecoration: 'none' } }}>
      <ResultSquare outcome={run.outcome} />
    </Box>
  </AppTooltip>
}

export function PipelineRunsSection({ histories, client, isActive }: { histories: RunHistory[]; client: AdoRequestClient; isActive: boolean }) {
  const [inspectId, setInspectId] = useState<string | null>(null)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!isActive) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [isActive])
  const inspected = histories.find(({ watch, runs }) => watch.id === inspectId && runs.some((r) => r.outcome === 'failed'))

  return (
    <>
      <TableContainer role="region" aria-label="Pipeline run history" tabIndex={0}>
        <Table size="small" aria-label="Pipeline run results" sx={{
          '& td, & th': { px: 3, py: 1.5 },
          '& thead th:first-of-type': { width: '45%' },
          '& thead th:nth-of-type(2)': { width: '32%' },
          '& tbody tr': { height: '3.8rem' },
          '& th[scope="row"]': { minWidth: 140, overflowWrap: 'anywhere' },
          '& tr[data-failing] > *': { bgcolor: 'color-mix(in srgb, var(--stratakit-color-bg-critical-base) 5%, var(--stratakit-color-bg-page-base))' },
          '& tr[data-failing] > :first-child': { boxShadow: 'inset 3px 0 var(--stratakit-color-border-critical-base)' },
        }}>
          <TableHead><TableRow>
            <TableCell scope="col">Pipeline / source</TableCell>
            <TableCell scope="col">Last {RECENT_RUNS} results →</TableCell>
            <TableCell scope="col">Latest result</TableCell>
          </TableRow></TableHead>
          <TableBody>{histories.map(({ watch, runs, error }) => {
            const latest = runs.at(-1)
            const name = watch.shortName || watch.name
            const failed = latest?.outcome === 'failed'
            return <TableRow key={watch.id} data-failing={!error && failed ? '' : undefined}>
              <TableCell component="th" scope="row">
                <AppTooltip title={`View all runs of ${watch.name} in Azure DevOps`}>
                  <Link href={pipelineDefinitionUrl(watch)} target="_blank" rel="noopener noreferrer"
                    aria-label={`${name}: view pipeline definition in Azure DevOps`}><strong>{name}</strong></Link>
                </AppTooltip>
                <Typography variant="body-md" color="text.secondary" sx={{ display: 'block' }}>
                  {watch.orgName}/{watch.projectName} · {watch.kind === 'build' ? 'Build' : `Release / ${watch.stageName}`}
                </Typography>
              </TableCell>
              <TableCell>
                {latest ? <Box sx={{ display: 'inline-flex', alignItems: 'center' }}>
                  {runs.map((run) => <ResultLink key={run.id} run={run} name={name} />)}
                </Box> : <Typography variant="body-sm" color="text.secondary">
                  {error ? 'History unavailable' : `No completed ${watch.kind === 'build' ? 'builds' : 'deployments'}`}
                </Typography>}
              </TableCell>
              <TableCell sx={{ minWidth: 144 }}>
                {error && <Alert severity="error">Could not check: {error}</Alert>}
                <Stack direction="row" sx={{ alignItems: 'center', gap: 0.5 }}>
                  <Typography variant="body-md" sx={{ fontWeight: 650,
                    color: !latest || error ? 'text.secondary' : `var(--stratakit-color-text-${failed ? 'critical' : 'positive'}-base)` }}>
                    {latest ? `${error ? 'Last known: ' : ''}${failed ? 'Failed' : 'Passed'}` : error ? 'Unknown' : 'No result yet'}
                  </Typography>
                  {runs.some((r) => r.outcome === 'failed') && <IconButton size="small" label={`Failure details for ${name}`}
                    onClick={() => setInspectId(watch.id)}><Icon href={svgDetails} /></IconButton>}
                </Stack>
                {latest ? <Typography variant="body-md" color="text.secondary">
                  {[resultContext(runs), formatTimeAgo(latest.finished, now)].filter(Boolean).join(' · ')}
                </Typography> : !error && <Typography variant="body-sm" color="text.secondary">Awaiting first {watch.kind === 'build' ? 'build' : 'deployment'}</Typography>}
              </TableCell>
            </TableRow>
          })}</TableBody>
        </Table>
      </TableContainer>
      <Stack direction="row" sx={{ flexWrap: 'wrap', alignItems: 'center', gap: 1.5, mt: 1, color: 'text.secondary' }}>
        {(['passed', 'warning', 'failed'] as const).map((outcome) => <Typography key={outcome} variant="body-sm"
          sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}><ResultSquare outcome={outcome} />{OUTCOME_LABELS[outcome]}</Typography>)}
        <Typography variant="body-sm" sx={{ ml: 'auto' }}>Oldest → latest · Canceled runs omitted</Typography>
      </Stack>
      {inspected && isActive && <PipelineFailureDialog history={inspected} client={client} onClose={() => setInspectId(null)} />}
    </>
  )
}
