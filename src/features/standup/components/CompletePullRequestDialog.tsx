import { useEffect, useId, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  FormHelperText,
  InputLabel,
  MenuItem,
  Select,
  Typography,
} from '@mui/material'
import type {
  PullRequestCompletion,
  PullRequestCompletionOptions,
  PullRequestMergeStrategy,
  TeamPullRequest,
} from '../../../ado/queryEngine'
import { PULL_REQUEST_MERGE_STRATEGIES } from '../../../ado/teamPullRequestInboxApi'
import { loadRememberedCompletionOptions, rememberCompletionOptions } from '../utils/pullRequestCompletionPreferences'

export type LoadMergeStrategies = (
  pr: Pick<TeamPullRequest, 'repositoryId' | 'targetBranch'>,
  signal: AbortSignal,
) => Promise<PullRequestMergeStrategy[]>

export type CompletePr = (pr: TeamPullRequest, options: PullRequestCompletionOptions) => Promise<PullRequestCompletion>

/** Azure DevOps' names for its merge types. */
const MERGE_STRATEGY_LABELS: Record<PullRequestMergeStrategy, string> = {
  noFastForward: 'Merge (no fast forward)',
  squash: 'Squash commit',
  rebase: 'Rebase and fast-forward',
  rebaseMerge: 'Semi-linear merge',
}

const wrapSx = { overflowWrap: 'anywhere' } as const

/**
 * Confirms completing a PR, with the merge type and options Azure DevOps' own Complete dialog offers. Each choice starts
 * from the one saved on the PR, then the one last used to complete a PR in this browser, then Azure DevOps' default.
 */
export function CompletePullRequestDialog({ pr, onLoadMergeStrategies, onComplete, onClose, onCompleted }: {
  pr: TeamPullRequest
  onLoadMergeStrategies: LoadMergeStrategies
  onComplete: CompletePr
  onClose: () => void
  onCompleted: (completion: PullRequestCompletion) => void
}) {
  const mergeTypeLabelId = useId()
  const [remembered] = useState(loadRememberedCompletionOptions)
  const [strategies, setStrategies] = useState<PullRequestMergeStrategy[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [mergeStrategy, setMergeStrategy] = useState<PullRequestMergeStrategy | ''>('')
  const [deleteSourceBranch, setDeleteSourceBranch] = useState(
    pr.completionOptions?.deleteSourceBranch ?? remembered.deleteSourceBranch ?? true,
  )
  // Moving work items is a side effect people expect to opt into, unless the PR already saved that choice.
  const [transitionWorkItems, setTransitionWorkItems] = useState(pr.completionOptions?.transitionWorkItems ?? false)
  const [completing, setCompleting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { repositoryId, targetBranch } = pr
  const savedStrategy = pr.completionOptions?.mergeStrategy
  const rememberedStrategy = remembered.mergeStrategy

  useEffect(() => {
    const controller = new AbortController()
    onLoadMergeStrategies({ repositoryId, targetBranch }, controller.signal).then(
      (allowed) => {
        if (controller.signal.aborted) return
        setStrategies(allowed)
        // A type this branch's policy rules out is skipped, but stays remembered for branches that allow it.
        const preferred = [savedStrategy, rememberedStrategy].find((strategy) => strategy && allowed.includes(strategy))
        setMergeStrategy(preferred ?? allowed[0] ?? '')
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return
        setLoadError(reason instanceof Error ? reason.message : 'Unable to load the merge types this branch allows.')
      },
    )
    return () => controller.abort()
  }, [onLoadMergeStrategies, repositoryId, targetBranch, savedStrategy, rememberedStrategy])

  const confirm = async () => {
    if (!mergeStrategy) return
    setCompleting(true)
    setError(null)
    try {
      const completion = await onComplete(pr, { mergeStrategy, deleteSourceBranch, transitionWorkItems })
      // A merge type the policy forced wasn't chosen, so it doesn't replace the one last picked.
      rememberCompletionOptions({ deleteSourceBranch, ...(strategies && strategies.length > 1 ? { mergeStrategy } : {}) })
      onCompleted(completion)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to complete the PR.')
    } finally {
      setCompleting(false)
    }
  }

  return (
    <Dialog open onClose={() => !completing && onClose()} fullWidth maxWidth="xs">
      <DialogTitle>Complete PR?</DialogTitle>
      <DialogContent>
        <Typography variant="body-sm" sx={wrapSx}>
          Complete PR {pr.id}? Azure DevOps merges <strong>{pr.sourceBranch ?? 'its source branch'}</strong> into{' '}
          <strong>{pr.targetBranch ?? 'its target branch'}</strong> and closes the PR.
        </Typography>
        {!strategies && !loadError ? (
          <Box role="status" sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 2, color: 'text.secondary' }}>
            <CircularProgress size={16} />
            <Typography variant="body-sm">Loading merge types…</Typography>
          </Box>
        ) : null}
        {loadError ? <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>{loadError}</Alert> : null}
        {strategies ? (
          <>
            <FormControl fullWidth disabled={completing || strategies.length < 2} sx={{ mt: 2.5 }}>
              <InputLabel id={mergeTypeLabelId}>Merge type</InputLabel>
              <Select
                labelId={mergeTypeLabelId}
                label="Merge type"
                value={mergeStrategy}
                onChange={(event) => setMergeStrategy(event.target.value as PullRequestMergeStrategy)}
              >
                {strategies.map((strategy) => (
                  <MenuItem key={strategy} value={strategy}>{MERGE_STRATEGY_LABELS[strategy]}</MenuItem>
                ))}
              </Select>
              {strategies.length < PULL_REQUEST_MERGE_STRATEGIES.length ? (
                <FormHelperText>The target branch's policy limits the merge types.</FormHelperText>
              ) : null}
            </FormControl>
            <Box sx={{ display: 'flex', flexDirection: 'column', mt: 1.5 }}>
              <FormControlLabel
                disabled={completing}
                control={<Checkbox checked={deleteSourceBranch} onChange={(_event, checked) => setDeleteSourceBranch(checked)} />}
                label={`Delete ${pr.sourceBranch ?? 'the source branch'} after merging`}
                sx={wrapSx}
              />
              {pr.linkedWorkItems.length ? (
                <FormControlLabel
                  disabled={completing}
                  control={<Checkbox checked={transitionWorkItems} onChange={(_event, checked) => setTransitionWorkItems(checked)} />}
                  label="Complete linked work items after merging"
                />
              ) : null}
            </Box>
          </>
        ) : null}
        {error ? <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>{error}</Alert> : null}
      </DialogContent>
      <DialogActions>
        {/* Merging can't be undone, so the safe choice takes focus. */}
        <Button onClick={onClose} disabled={completing} autoFocus>Cancel</Button>
        <Button variant="contained" onClick={confirm} disabled={!mergeStrategy || completing}>
          {completing ? 'Completing…' : 'Complete'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
