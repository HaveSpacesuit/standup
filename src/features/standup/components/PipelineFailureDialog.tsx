import { useEffect, useState } from 'react'
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Link, MenuItem, Stack, TextField, Typography } from '@mui/material'
import type { AdoRequestClient } from '../../../ado/httpClient'
import { loadPipelineFailure, type PipelineFailure } from '../../../ado/pipelineFailureApi'
import type { PipelineRun, RunHistory } from '../../../ado/pipelineRunsApi'
import { testPipelineErrorMessage } from '../utils/testPipelineErrors'
import type { TestPipeline } from '../utils/testPipelines'

function FailureReport({ client, watch, run }: { client: AdoRequestClient; watch: TestPipeline; run: PipelineRun }) {
  const [details, setDetails] = useState<PipelineFailure[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    loadPipelineFailure(client, watch, run, controller.signal)
      .then((items) => { if (!controller.signal.aborted) setDetails(items) })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(testPipelineErrorMessage(cause)) })
    return () => controller.abort()
  }, [client, watch, run])
  if (error) return <Alert severity="error">Could not load failure details: {error}</Alert>
  if (!details) return <Typography role="status">Loading failure details…</Typography>
  return <FailureDetails details={details} />
}

export function FailureDetails({ details }: { details: PipelineFailure[] }) {
  if (!details.length) return <Typography>Azure DevOps did not report a failed step or an error message for this attempt. Open the run to inspect its logs.</Typography>
  return <Stack spacing={1.5} sx={{ overflowWrap: 'anywhere' }}>
    {details.map(({ location, messages }, i) => (
      <Box key={`${location}:${i}`}>
        <Typography variant="body-md" sx={{ fontWeight: 650 }}>{location}</Typography>
        {messages.length ? <Box component="ul" sx={{ m: 0, pl: 2.5, whiteSpace: 'pre-wrap' }}>
          {messages.map((message, j) => <li key={j}>{message}</li>)}
        </Box> : <Typography variant="body-sm" color="text.secondary">Azure DevOps did not provide an error message for this step.</Typography>}
      </Box>
    ))}
  </Stack>
}

export function PipelineFailureDialog({ history, client, onClose }: { history: RunHistory; client: AdoRequestClient; onClose: () => void }) {
  const { watch } = history
  const failures = history.runs.filter((run) => run.outcome === 'failed').reverse()
  const [id, setId] = useState(failures[0].id)
  const run = failures.find((item) => item.id === id) ?? failures[0]
  const label = (r: PipelineRun) => `${r.name} · ${new Date(r.finished).toLocaleString()}`
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Failure details</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Box>
            <Typography variant="body-md" sx={{ fontWeight: 650 }}>{watch.shortName || watch.name}</Typography>
            <Typography variant="body-sm" color="text.secondary">{watch.orgName}/{watch.projectName}{watch.kind === 'release' && ` · ${watch.stageName}`}</Typography>
          </Box>
          {failures.length > 1 ? <TextField select label="Failed run" value={run.id} onChange={(event) => setId(Number(event.target.value))}>
            {failures.map((item) => <MenuItem key={item.id} value={item.id}>{label(item)}</MenuItem>)}
          </TextField> : <Typography variant="body-sm">{label(run)}</Typography>}
          <FailureReport key={run.id} client={client} watch={watch} run={run} />
          <Link href={run.url} target="_blank" rel="noopener noreferrer">Open run in Azure DevOps ↗</Link>
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
    </Dialog>
  )
}
