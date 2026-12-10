import { useMemo, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormLabel,
  Radio,
  RadioGroup,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material'
import type { TeamPullRequest } from '../../../ado/queryEngine'
import type { SprintRecoveryActions } from '../hooks/useSprintRecoveryActions'
import { toErrorMessage } from '../hooks/queryErrors'
import { projectShareWithout, type ReadySprintForecast } from '../utils/sprintForecast'
import type { SprintRecovery } from '../utils/sprintRecoveryInput'
import { findMention, getDefaultMentionText, getFirstName, type MentionCandidate } from '../utils/sprintRecoveryMention'
import { CompletePullRequestDialog } from './CompletePullRequestDialog'
import { ItemLine, LoadChip, RecoveryChip } from './SprintRecoveryParts'
import { STATE_TEXT, describeTrimReason, formatShare, plural } from '../utils/sprintRecoveryText'

/** The dialog the panel has open, with what it needs; null for none. */
export type RecoveryDialog =
  | { kind: 'mention'; ideaKey: string; itemId: number; pr: TeamPullRequest; candidates: readonly MentionCandidate[]; initialId: string }
  | { kind: 'complete'; ideaKey: string; itemId: number; pr: TeamPullRequest }
  | { kind: 'move'; itemIds: readonly number[]; lever: 'stalled' | 'trim' }

type DialogProps<K extends RecoveryDialog['kind']> = {
  dialog: Extract<RecoveryDialog, { kind: K }>
  recovery: SprintRecovery
  actions: SprintRecoveryActions
  onClose: () => void
}

/** Swaps the old person's @name for the new one's, when the text still has it, so changing who to ask keeps what was written. */
function retargetMention(text: string, from: MentionCandidate, to: MentionCandidate): string {
  const found = findMention(text, from.name)
  return found ? `${text.slice(0, found.start)}@${getFirstName(to.name)}${text.slice(found.end)}` : text
}

export function MentionDialog({ dialog, actions, onClose }: Omit<DialogProps<'mention'>, 'recovery'>) {
  const { candidates, pr } = dialog
  const [selectedId, setSelectedId] = useState(dialog.initialId)
  const selected = candidates.find((candidate) => candidate.id === selectedId) ?? candidates[0]
  const [text, setText] = useState(() => getDefaultMentionText(selected.name))
  const [posting, setPosting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const first = getFirstName(selected.name)
  const notifies = findMention(text, selected.name) !== null

  const choose = (candidate: MentionCandidate) => {
    setText((current) => retargetMention(current, selected, candidate))
    setSelectedId(candidate.id)
  }
  const post = async () => {
    setPosting(true)
    setError(null)
    try {
      await actions.mention(dialog.ideaKey, pr, selected, text)
      actions.note('finish', [dialog.itemId], `Mentioned ${first} on the pull request`)
      onClose()
    } catch (reason) {
      setError(toErrorMessage(reason, 'The comment could not be posted.'))
      setPosting(false)
    }
  }

  return (
    <Dialog open onClose={() => !posting && onClose()} fullWidth maxWidth="sm">
      <DialogTitle>Mention someone on the pull request?</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Typography variant="body-sm" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{pr.id} · {pr.title}</Typography>
        <FormControl>
          <FormLabel>Teammates who haven’t voted yet</FormLabel>
          <RadioGroup value={selected.id} onChange={(_, value) => {
            const next = candidates.find((candidate) => candidate.id === value)
            if (next) choose(next)
          }}>
            {candidates.map((candidate) => (
              <FormControlLabel
                key={candidate.id}
                value={candidate.id}
                disabled={candidate.outToday}
                control={<Radio />}
                label={(
                  <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.75 }}>
                    <span>{candidate.name}</span>
                    {candidate.outToday ? <RecoveryChip>Out today</RecoveryChip> : candidate.label ? <LoadChip label={candidate.label} /> : null}
                  </Box>
                )}
              />
            ))}
          </RadioGroup>
        </FormControl>
        <TextField
          label="Comment"
          multiline
          minRows={3}
          value={text}
          onChange={(event) => setText(event.target.value)}
          helperText={notifies ? `Notifies ${first}.` : `No @${first} in the text, so nobody would be notified.`}
        />
        <Alert severity="warning">This posts a comment on the pull request and notifies the person you mention. It can’t be taken back from here.</Alert>
        {error ? <Alert severity="error">{error}</Alert> : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={posting}>Cancel</Button>
        <Button variant="contained" onClick={post} disabled={posting || text.trim() === ''}>Post comment</Button>
      </DialogActions>
    </Dialog>
  )
}

export function CompleteDialog({ dialog, actions, onClose }: Omit<DialogProps<'complete'>, 'recovery'>) {
  return (
    <CompletePullRequestDialog
      pr={dialog.pr}
      onLoadMergeStrategies={actions.loadMergeStrategies}
      onComplete={actions.completePullRequest}
      onClose={onClose}
      onCompleted={(completion) => {
        actions.note(
          'finish',
          [dialog.itemId],
          completion === 'completed' ? 'Completed the pull request' : 'Completion started. It finishes once Azure DevOps has merged the pull request',
        )
        onClose()
      }}
    />
  )
}

function whyMoving(recovery: SprintRecovery, itemId: number): string | null {
  const trim = recovery.plan.trim.find((idea) => idea.itemId === itemId)
  if (trim) return describeTrimReason(trim.reason)
  const stalled = recovery.plan.stalled.find((idea) => idea.itemId === itemId && idea.kind === 'blocked')
  return stalled ? describeTrimReason({ kind: 'blocked', idleWorkingDays: stalled.idleWorkingDays }) : null
}

export function MoveDialog({ dialog, recovery, actions, forecast, sprintName, onClose, onMoved }: DialogProps<'move'> & {
  forecast: ReadySprintForecast
  sprintName: string
  /** Called once everything moved, so the panel can clear its ticks. */
  onMoved: () => void
}) {
  const next = actions.nextSprint
  const cards = useMemo(() => dialog.itemIds.flatMap((id) => recovery.cards.get(id) ?? []), [dialog.itemIds, recovery.cards])
  const effort = cards.reduce((sum, card) => sum + (card.effort ?? 0), 0)
  const [moving, setMoving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [problems, setProblems] = useState<string[]>([])
  const leavable = forecast.current.total - forecast.current.complete
  const scopeAfter = forecast.current.total - Math.min(effort, Math.max(leavable, 0))
  const shareNow = forecast.projected.total > 0 ? forecast.projected.complete / forecast.projected.total : 0

  if (!next) return null
  const move = async () => {
    setMoving(true)
    setError(null)
    try {
      const outcome = await actions.moveToNextSprint(dialog.itemIds, dialog.lever)
      const unmoved = [...outcome.failed.map((failure) => failure.message)]
      if (outcome.skipped.length > 0) unmoved.push(`${plural(outcome.skipped.length, 'item')} not tried, because Azure DevOps refused the first change.`)
      if (unmoved.length === 0) {
        onMoved()
        onClose()
        return
      }
      if (outcome.moved.length > 0) onMoved()
      setProblems([`${outcome.moved.length} of ${dialog.itemIds.length} moved.`, ...unmoved])
    } catch (reason) {
      setError(toErrorMessage(reason, 'The items could not be moved.'))
    } finally {
      setMoving(false)
    }
  }

  return (
    <Dialog open onClose={() => !moving && onClose()} fullWidth maxWidth="md">
      <DialogTitle>Move {plural(cards.length, 'item')} to {next.name}?</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <Typography variant="body-sm" color="text.secondary">{sprintName} → {next.name} · {effort} pts</Typography>
        <Alert severity="info">Only the Iteration Path changes. Owner, state and comments stay as they are. Nothing is deleted, and you can undo this right after.</Alert>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell>Item</TableCell>
              <TableCell>Owner · state</TableCell>
              <TableCell align="right">Effort</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {cards.map((card) => {
              const owner = recovery.items.get(card.id)?.owner
              const why = whyMoving(recovery, card.id)
              return (
                <TableRow key={card.id}>
                  <TableCell>
                    <ItemLine card={{ ...card, effort: undefined }} />
                    {why ? <Typography variant="caption-md" color="text.secondary">{why}</Typography> : null}
                  </TableCell>
                  <TableCell>
                    {owner ? getFirstName(recovery.plan.loads.get(owner)?.member.name ?? owner) : 'Unassigned'} · {STATE_TEXT[card.status]}
                  </TableCell>
                  <TableCell align="right">{card.effort ?? '–'}</TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2, typography: 'body-sm' }}>
          <span>Forecast <b>{formatShare(shareNow)}</b> → <b>{formatShare(projectShareWithout(forecast, effort))}</b></span>
          <span>{sprintName} scope <b>{forecast.current.total}</b> → <b>{scopeAfter}</b> pts</span>
        </Box>
        <Typography variant="body-sm" color="text.secondary">{next.name} picks up {effort} pts. Plan it there when you’re ready.</Typography>
        {problems.length > 0 ? (
          <Alert severity="warning">
            {problems.map((problem) => <div key={problem}>{problem}</div>)}
          </Alert>
        ) : null}
        {error ? <Alert severity="error">{error}</Alert> : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={moving}>{problems.length > 0 ? 'Close' : 'Cancel'}</Button>
        {problems.length === 0 ? <Button variant="contained" onClick={move} disabled={moving || cards.length === 0}>Move {plural(cards.length, 'item')}</Button> : null}
      </DialogActions>
    </Dialog>
  )
}
