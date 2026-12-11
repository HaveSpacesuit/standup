import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from '@mui/material'
import type { TeamPullRequest } from '../../../ado/queryEngine'
import type { PullRequestActionDialogState } from '../hooks/usePullRequestActions'
import { CompletePullRequestDialog, type CompletePr, type LoadMergeStrategies } from './CompletePullRequestDialog'
import type { QueueableCheck } from './pullRequestTableDisplay'

function quoteNames(checks: readonly QueueableCheck[]): string {
  return checks.map((check) => `“${check.name}”`).join(', ')
}

/** How the dialog speaks of its checks: expired ones are queued again, failed ones run again, and a mix is queued. */
function getQueueCopy(checks: readonly QueueableCheck[]) {
  const many = checks.length > 1
  if (checks.every((check) => check.kind === 'failed')) {
    return {
      title: many ? `Re-run ${checks.length} failed validations?` : 'Re-run failed validation?',
      verb: 'Re-run',
      action: many ? 'Re-run validations' : 'Re-run validation',
      busy: 'Re-running…',
      condition: 'the required policy is still failing',
    }
  }
  if (checks.every((check) => check.kind !== 'failed')) {
    return {
      title: many ? `Queue ${checks.length} expired validations?` : 'Queue expired validation?',
      verb: 'Queue',
      action: many ? 'Queue validations' : 'Queue validation',
      busy: 'Queueing…',
      condition: 'its previous build has finished and the required policy is still expired',
    }
  }
  return {
    title: `Queue ${checks.length} validations?`,
    verb: 'Queue',
    action: 'Queue validations',
    busy: 'Queueing…',
    condition: 'its previous build has finished and the required policy is still expired or failing',
  }
}

/** The confirmations behind a pull request's quick actions, opened by the state `usePullRequestActions` keeps. */
export function PullRequestActionDialogs({ pr, dialogs, onLoadMergeStrategies, onComplete }: {
  pr: TeamPullRequest
  dialogs: PullRequestActionDialogState
  onLoadMergeStrategies: LoadMergeStrategies
  onComplete: CompletePr
}) {
  const { queue, publish, complete } = dialogs
  const copy = queue ? getQueueCopy(queue.checks) : null

  return (
    <>
      {queue && copy ? (
        <Dialog open onClose={() => !queue.busy && queue.close()} fullWidth maxWidth="xs">
          <DialogTitle>{copy.title}</DialogTitle>
          <DialogContent>
            <Typography variant="body-sm">
              {copy.verb} {quoteNames(queue.checks)} for PR {pr.id}? {queue.checks.length === 1 ? 'It is' : 'Each is'} checked against
              Azure DevOps again first, and only {copy.verb === 'Re-run' ? 'runs again' : 'queues'} if {copy.condition}.
            </Typography>
            {queue.error ? <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>{queue.error}</Alert> : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={queue.close} disabled={queue.busy}>Cancel</Button>
            <Button variant="contained" onClick={queue.confirm} disabled={queue.busy}>
              {queue.busy ? copy.busy : copy.action}
            </Button>
          </DialogActions>
        </Dialog>
      ) : null}
      {publish ? (
        <Dialog open onClose={() => !publish.busy && publish.close()} fullWidth maxWidth="xs">
          <DialogTitle>Publish draft PR?</DialogTitle>
          <DialogContent>
            <Typography variant="body-sm">
              Publish PR {pr.id}? Azure DevOps adds its required reviewers, evaluates branch policies, and opens it for voting.
            </Typography>
            {publish.error ? <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>{publish.error}</Alert> : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={publish.close} disabled={publish.busy}>Cancel</Button>
            <Button variant="contained" onClick={publish.confirm} disabled={publish.busy} autoFocus>
              {publish.busy ? 'Publishing…' : 'Publish'}
            </Button>
          </DialogActions>
        </Dialog>
      ) : null}
      {complete ? (
        <CompletePullRequestDialog
          pr={pr}
          onLoadMergeStrategies={onLoadMergeStrategies}
          onComplete={onComplete}
          onClose={complete.close}
          onCompleted={complete.completed}
        />
      ) : null}
    </>
  )
}
