import { useId, useMemo, useState } from 'react'
import { Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgCopy from '@stratakit/icons/copy.svg'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { TeamProfile } from '../../../appSettings'
import { useCompletedPullRequests } from '../hooks/useCompletedPullRequests'
import { formatStandupNotes, getStandupNotes, getStandupWindowStart, type StandupNotesInput } from '../utils/standupNotes'

type StandupNotesDialogProps = Omit<StandupNotesInput, 'now' | 'completedPullRequests'> & {
  queryEngine: AdoQueryEngine | null
  team: Pick<TeamProfile, 'orgName' | 'projectName'> | undefined
  /** The viewer's Azure DevOps identity ID, which finds the pull requests they completed. */
  userId: string | undefined
  onClose: () => void
}

const COPY_MESSAGES = {
  idle: '',
  copied: 'Copied standup notes',
  failed: 'The browser blocked the copy. Select the text and copy it instead.',
} as const

/**
 * The viewer's standup update, drafted from their assignments, to edit and copy as plain text. The draft follows the
 * data, such as item histories arriving after the dialog opens, until the viewer edits it.
 */
export function StandupNotesDialog({ rows, detailsByItemId, viewer, members, currentIterationName, pullRequestsByItemId, queryEngine, team, userId, onClose }: StandupNotesDialogProps) {
  const titleId = useId()
  // Fixed when the dialog opens, so "yesterday" doesn't move while the notes are being edited.
  const [now] = useState(() => Date.now())
  const completed = useCompletedPullRequests({ queryEngine, team, userId, since: getStandupWindowStart(now).getTime() })
  const notes = useMemo(
    () => getStandupNotes({ rows, detailsByItemId, viewer, members, currentIterationName, now, pullRequestsByItemId, completedPullRequests: completed.pullRequests }),
    [rows, detailsByItemId, viewer, members, currentIterationName, now, pullRequestsByItemId, completed.pullRequests],
  )
  const draft = useMemo(() => formatStandupNotes(notes), [notes])
  const [edited, setEdited] = useState<string | null>(null)
  const [copy, setCopy] = useState<keyof typeof COPY_MESSAGES>('idle')
  const text = edited ?? draft

  const copyNotes = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopy('copied')
    } catch {
      setCopy('failed')
    }
  }

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" aria-labelledby={titleId}>
      <DialogTitle id={titleId}>Standup notes</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Typography variant="body-sm" color="text.secondary">
          Drafted from your assignments and what changed since {notes.since}. Edit it, then copy it into your standup thread.
        </Typography>
        {completed.failed ? (
          <Typography role="status" variant="body-sm" color="error">
            Couldn&apos;t read the pull requests you completed, so they aren&apos;t listed.
          </Typography>
        ) : null}
        <TextField
          multiline
          fullWidth
          minRows={12}
          maxRows={20}
          value={text}
          onChange={(event) => {
            setEdited(event.target.value)
            setCopy('idle')
          }}
          slotProps={{ htmlInput: { 'aria-labelledby': titleId, spellCheck: true } }}
        />
      </DialogContent>
      <DialogActions>
        <Typography
          role="status"
          variant="body-sm"
          color={copy === 'failed' ? 'error' : 'text.secondary'}
          sx={{ mr: 'auto', pl: 1 }}
        >
          {COPY_MESSAGES[copy]}
        </Typography>
        <Button onClick={onClose}>Close</Button>
        <Button variant="contained" autoFocus startIcon={<Icon href={svgCopy} />} onClick={() => void copyNotes()}>Copy</Button>
      </DialogActions>
    </Dialog>
  )
}
