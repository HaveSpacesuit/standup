import { useRef, useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField } from '@mui/material'
import type { TestPipeline } from '../utils/testPipelines'
import { pipelineCalendarWindow } from '../utils/pipelineCalendar'
import { PipelineRegistrationEditor } from './PipelineRegistrationEditor'

type Props = {
  pat: string | null
  defaultOrg: string
  defaultProject: string
  watches: TestPipeline[]
  historyDays: number
  onSave: (watches: TestPipeline[], days: number) => void
  onClose: () => void
}

export function PipelineOptionsDialog({ pat, defaultOrg, defaultProject, watches, historyDays, onSave, onClose }: Props) {
  const [draft, setDraft] = useState(watches)
  const [days, setDays] = useState(String(historyDays))
  const [daysError, setDaysError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [error, setError] = useState<string | null>(null)
  const save = () => {
    try {
      pipelineCalendarWindow(Number(days))
    } catch (cause) {
      setDaysError(cause instanceof Error ? cause.message : String(cause))
      inputRef.current?.focus()
      return
    }
    try {
      onSave(draft.map((watch) => ({ ...watch, shortName: watch.shortName?.trim() || undefined })), Number(days))
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Pipeline options</DialogTitle>
      <DialogContent>
        <TextField type="number" label="Calendar history (days)" value={days} inputRef={inputRef}
          onChange={(event) => { setDays(event.target.value); setDaysError(null) }}
          error={Boolean(daysError)} helperText={daysError ?? 'Includes today. Runs still shows the last ten results regardless of age.'}
          slotProps={{ htmlInput: { min: 1, step: 1 } }} sx={{ mb: 2 }} />
        <PipelineRegistrationEditor mode="runs" pat={pat} defaultOrg={defaultOrg} defaultProject={defaultProject}
          pipelines={draft} onChange={setDraft} />
        {error && <Alert severity="error">{error}</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={save}>Save</Button>
      </DialogActions>
    </Dialog>
  )
}
