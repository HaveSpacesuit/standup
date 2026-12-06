import { useState } from 'react'
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material'
import type { TestPipeline } from '../utils/testPipelines'
import { PipelineRegistrationEditor } from './PipelineRegistrationEditor'

type Props = {
  pat: string | null
  defaultOrg: string
  defaultProject: string
  watches: TestPipeline[]
  onSave: (watches: TestPipeline[]) => void
  onClose: () => void
}

export function PipelineOptionsDialog({ pat, defaultOrg, defaultProject, watches, onSave, onClose }: Props) {
  const [draft, setDraft] = useState(watches)
  const [error, setError] = useState<string | null>(null)
  const save = () => {
    try {
      onSave(draft.map((watch) => ({ ...watch, shortName: watch.shortName?.trim() || undefined })))
      onClose()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Pipeline options</DialogTitle>
      <DialogContent>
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
