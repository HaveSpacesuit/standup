import { useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, Stack, Typography } from '@mui/material'
import { mapWithConcurrency } from '../../../ado/concurrency'
import type { AdoRequestClient } from '../../../ado/httpClient'
import { loadPipelineFailure } from '../../../ado/pipelineFailureApi'
import { OUTCOME_LABELS, pipelineRunStatusLabel, type PipelineRun, type RunHistory } from '../../../ado/pipelineRunsApi'
import { startOfLocalDay } from '../utils/dateOnly'
import { describePipelineDay } from '../utils/pipelineCalendar'
import { compareFailureEvidence, type FailureCache, type FailureLookup } from '../utils/pipelineFailureEvidence'
import { formatRunDay, formatRunTime, pluralizeTests } from '../utils/testHealth'
import { testPipelineErrorMessage } from '../utils/testPipelineErrors'
import { FailureDetails } from './PipelineFailureDialog'

type Props = {
  history: RunHistory
  day: number
  days: Map<number, PipelineRun[]>
  client: AdoRequestClient
  cache: FailureCache
  onClose: () => void
}

function DayReport({ history, day, runs, client, cache, onViewDay }: Omit<Props, 'days' | 'onClose'> & {
  runs: PipelineRun[]; onViewDay: (day: number) => void
}) {
  const { watch } = history
  const [includeEarlier, setIncludeEarlier] = useState(false)
  const [retry, setRetry] = useState(0)
  const newest = useMemo(() => runs.toReversed(), [runs])
  const failures = useMemo(() => newest.filter((run) => run.outcome === 'failed'), [newest])
  const earlier = useMemo(() => failures.length ? history.runs.filter((run) => run.outcome === 'failed' && run.finished < day).reverse() : [],
    [history.runs, failures, day])
  const targets = useMemo(() => includeEarlier ? [...failures, ...earlier] : failures, [failures, earlier, includeEarlier])
  const [loaded, setLoaded] = useState<{ targets: PipelineRun[]; retry: number; reports: Map<number, FailureLookup> } | null>(null)
  useEffect(() => {
    if (!targets.length) return
    const controller = new AbortController()
    const { signal } = controller
    void mapWithConcurrency(targets, 4, async (run): Promise<[number, FailureLookup]> => {
      const key = JSON.stringify([watch.orgName, watch.projectName, watch.kind, watch.definitionId, watch.stageDefinitionId, run.id])
      try {
        signal.throwIfAborted()
        const details = cache.get(key) ?? await loadPipelineFailure(client, watch, run, signal)
        signal.throwIfAborted()
        cache.set(key, details)
        return [run.id, { details }]
      } catch (cause) {
        return [run.id, { error: testPipelineErrorMessage(cause) }]
      }
    }).then((entries) => {
      if (!signal.aborted) setLoaded({ targets, retry, reports: new Map(entries) })
    })
    return () => controller.abort()
  }, [cache, client, watch, targets, retry])

  const { status, streak, tile, warnings } = describePipelineDay(runs)
  const reports = loaded?.reports ?? new Map<number, FailureLookup>()
  const checking = targets.length > 0 && (loaded?.targets !== targets || loaded.retry !== retry)
  const { matches, checked, withoutMessage } = compareFailureEvidence(targets, reports, day)
  const unreadable = targets.filter((run) => reports.get(run.id)?.error)
  const ending = streak === 1 ? `Latest ${OUTCOME_LABELS[newest[0].outcome].toLowerCase()}` : `Last ${streak} ${tile.failed ? 'failed' : 'passed'}`
  return <Stack spacing={1.5}>
    <Box>
      <Typography variant="body-lg" sx={{ fontWeight: 700 }}>{status}{runs.length > 1 && ` · ${ending}`}</Typography>
      <Typography variant="body-sm" color="text.secondary">
        {pluralizeTests(runs.length, watch.kind === 'release' ? 'deployment attempt' : 'run')}: {runs.length - failures.length - warnings} passed, {warnings} passed with warnings, {failures.length} failed
      </Typography>
    </Box>
    {failures.length > 0 && <Box sx={{ borderInlineStart: '3px solid var(--stratakit-color-border-accent-base)', pl: 1.5, overflowWrap: 'anywhere' }}>
      <Typography variant="body-md" render={<h3 />} sx={{ fontWeight: 650 }}>Reported errors</Typography>
      {matches.map(({ location, message, runs: matching }) => {
        const dates = new Set(matching.map((run) => startOfLocalDay(run.finished)))
        const ids = new Set(matching.map((run) => run.id))
        const firstDifferent = newest.findIndex((run) => !ids.has(run.id))
        const consecutive = firstDifferent < 0 ? newest.length : firstDifferent
        return <Box key={JSON.stringify([location, message])} sx={{ my: 1 }}>
          <Typography variant="body-md" sx={{ fontWeight: 650 }}>Repeated error: {message}</Typography>
          <Typography variant="body-sm" color="text.secondary">{location}{consecutive > 1 && ` · Last ${consecutive} attempts match`}</Typography>
          <details><summary>{pluralizeTests(matching.length, 'matching attempt')} across {pluralizeTests(dates.size, 'day')}</summary>
            <Box component="ul" sx={{ my: .5, pl: 2.5 }}>{matching.map((run) => <li key={run.id}>
              <Link href={run.url} target="_blank" rel="noopener noreferrer">{run.name}</Link> · {new Date(run.finished).toLocaleString()}
            </li>)}</Box>
            {[...dates].filter((date) => date !== day).map((date) => <Button key={date} size="small" onClick={() => onViewDay(date)}>View {formatRunDay(new Date(date))}</Button>)}
          </details>
        </Box>
      })}
      <Typography variant="body-sm" role="status" color="text.secondary">
        {checking ? 'Checking failed attempts…' : `${checked} of ${targets.length} failed attempts checked.`}
        {withoutMessage > 0 && ` ${withoutMessage} without a comparable step and message.`}
        {!checking && !matches.length && checked - withoutMessage > 1 && ' No repeated error in the reported details.'}
      </Typography>
      {unreadable.length > 0 && <Alert severity="warning">
        Could not check {pluralizeTests(unreadable.length, 'failed attempt')}.
        <details><summary>Lookup errors</summary>{unreadable.map((run) => <div key={run.id}>{run.name}: {reports.get(run.id)?.error}</div>)}</details>
        <Button size="small" disabled={checking} onClick={() => setRetry((n) => n + 1)}>Retry failed lookups</Button>
      </Alert>}
      {earlier.length > 0 && !includeEarlier && <Button size="small" disabled={checking} onClick={() => setIncludeEarlier(true)}>
        Check {pluralizeTests(earlier.length, 'earlier failure')} in this window
      </Button>}
    </Box>}
    <Typography variant="body-sm" color="text.secondary">All {watch.kind === 'release' ? 'attempts' : 'runs'} · Newest first · Local finish time</Typography>
    <Box component="ol" sx={{ listStyle: 'none', p: 0, m: 0 }}>
      {newest.map((run) => {
        const report = reports.get(run.id)
        return <Box component="li" key={run.id} sx={{ py: 1, borderTop: 1, borderColor: 'divider', overflowWrap: 'anywhere' }}>
          <Stack direction="row" sx={{ gap: 1, flexWrap: 'wrap', alignItems: 'baseline' }}>
            <time dateTime={new Date(run.finished).toISOString()}>{formatRunTime(new Date(run.finished))}</time>
            <Link href={run.url} target="_blank" rel="noopener noreferrer">{run.name}</Link>
            <Typography variant="body-sm" sx={{ ml: 'auto', color: run.outcome === 'failed' ? 'var(--stratakit-color-text-critical-base)' : 'text.secondary' }}>{pipelineRunStatusLabel(run)}</Typography>
          </Stack>
          {run.outcome === 'failed' && <details><summary>Failure details</summary>
            {report?.details ? <FailureDetails details={report.details} /> : report?.error ? <Alert severity="error">{report.error}</Alert> : 'Loading failure details…'}
          </details>}
        </Box>
      })}
    </Box>
  </Stack>
}

export function PipelineDayDialog({ history, day: openingDay, days, client, cache, onClose }: Props) {
  const [trail, setTrail] = useState<number[]>([openingDay])
  const day = trail.at(-1)!
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [day])
  return <Dialog open onClose={onClose} fullWidth maxWidth="sm">
    <DialogTitle ref={heading} tabIndex={-1}>{history.watch.shortName || history.watch.name} · {new Date(day).toLocaleDateString(undefined, { dateStyle: 'full' })}</DialogTitle>
    <DialogContent>{trail.map((date) => {
      const entries = days.get(date)
      return <Box key={date} hidden={date !== day}>{entries ? <DayReport history={history} day={date} runs={entries} client={client} cache={cache}
        onViewDay={(next) => setTrail((previous) => [...previous, next])} /> : <Typography>This day is no longer in the loaded history.</Typography>}</Box>
    })}</DialogContent>
    <DialogActions>{trail.length > 1 && <Button onClick={() => setTrail((previous) => previous.slice(0, -1))}>Back to day</Button>}
      <Button onClick={onClose}>Close</Button></DialogActions>
  </Dialog>
}
