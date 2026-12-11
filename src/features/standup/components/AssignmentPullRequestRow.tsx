import { memo, useMemo } from 'react'
import { Box, Button } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgGitMerge from '@stratakit/icons/git-merge.svg'
import svgPlay from '@stratakit/icons/play.svg'
import svgSend from '@stratakit/icons/send.svg'
import type { TeamPullRequest } from '../../../ado/queryEngine'
import type { AssignmentPullRequestActions } from '../hooks/useAssignmentPullRequests'
import { usePullRequestActions } from '../hooks/usePullRequestActions'
import { getSoleBlockerChecks, type AssignmentPullRequest } from '../utils/assignmentPullRequests'
import { DevelopmentPullRequestRow } from './DevelopmentPullRequestRow'
import { PullRequestActionDialogs } from './PullRequestActionDialogs'
import { getAssignmentPullRequestStep } from './myAssignmentsDisplay'
import { getPullRequestTableStep, type QueueableCheck } from './pullRequestTableDisplay'

const NO_CHECKS: readonly QueueableCheck[] = []

const unavailable = () => Promise.reject(new Error('This pull request cannot be changed here.'))

type AssignmentPullRequestRowProps = {
  pullRequest: AssignmentPullRequest
  showRepository: boolean
  /** The signed-in user, who the pull request's step is worded for. */
  currentUserId?: string
  /** Absent where the item is read-only, such as one handed off to QA. */
  actions?: AssignmentPullRequestActions
  /** The pull request is being read again after an action. */
  reloading?: boolean
}

type InboxPullRequestRowProps = Omit<AssignmentPullRequestRowProps, 'pullRequest'> & {
  pullRequest: AssignmentPullRequest & { inbox: TeamPullRequest }
}

const statusSx = { color: 'success.main', px: 1.5, fontSize: 11 } as const

function InboxPullRequestRow({ pullRequest, showRepository, currentUserId, actions, reloading = false }: InboxPullRequestRowProps) {
  const pr = pullRequest.inbox
  const soleBlocker = useMemo(() => getSoleBlockerChecks(pr), [pr])
  const completable = Boolean(getPullRequestTableStep(pr, currentUserId).canComplete)
  const state = usePullRequestActions({
    pr,
    queueChecks: actions ? soleBlocker : NO_CHECKS,
    completable: Boolean(actions) && completable,
    onQueue: actions?.onQueue ?? unavailable,
    onPublish: actions?.onPublish ?? unavailable,
  })
  const step = getAssignmentPullRequestStep(pr, soleBlocker, currentUserId)
  const { queueable, queued, canPublish, showPublished, canComplete, completion, queueLabel } = state
  const hasActions = Boolean(actions) && (canPublish || queueable.length > 0 || queued || showPublished || canComplete || completion)

  return (
    <>
      <DevelopmentPullRequestRow
        pullRequest={pullRequest.summary}
        showRepository={showRepository}
        step={step}
        draft={pr.isDraft}
        updatingLabel={reloading ? `Updating PR ${pr.id}` : undefined}
        actions={hasActions ? (
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 0.5, ml: -1.5, mt: 0.25 }}>
            {canPublish ? (
              <Button
                size="small"
                variant="text"
                startIcon={<Icon href={svgSend} />}
                aria-label={`Publish draft PR ${pr.id}`}
                onClick={state.openPublish}
                sx={{ whiteSpace: 'nowrap' }}
              >
                Publish
              </Button>
            ) : null}
            {queueable.length ? (
              <Button
                size="small"
                variant="text"
                startIcon={<Icon href={svgPlay} />}
                aria-label={`${queueLabel} for PR ${pr.id}: ${queueable.map((check) => check.name).join(', ')}`}
                onClick={state.openQueue}
                sx={{ whiteSpace: 'nowrap' }}
              >
                {queueLabel}
              </Button>
            ) : null}
            {canComplete ? (
              <Button
                size="small"
                variant="text"
                startIcon={<Icon href={svgGitMerge} />}
                aria-label={`Complete PR ${pr.id}`}
                onClick={state.openComplete}
                sx={{ whiteSpace: 'nowrap' }}
              >
                Complete
              </Button>
            ) : null}
            {queued ? <Box component="span" role="status" sx={statusSx}>Queued</Box> : null}
            {showPublished ? <Box component="span" role="status" sx={statusSx}>Published</Box> : null}
            {completion ? <Box component="span" role="status" sx={statusSx}>{completion === 'completed' ? 'Completed' : 'Completing'}</Box> : null}
          </Box>
        ) : undefined}
      />
      {actions ? <PullRequestActionDialogs pr={pr} dialogs={state.dialogs} onLoadMergeStrategies={actions.onLoadMergeStrategies} onComplete={actions.onComplete} /> : null}
    </>
  )
}

/**
 * A pull request under a work item: where it stands, plus buttons to publish a draft, queue or re-run the validations
 * that alone stop it completing, and complete it. A pull request the team inbox has not read shows as the board has it.
 */
export const AssignmentPullRequestRow = memo(function AssignmentPullRequestRow({ pullRequest, ...rest }: AssignmentPullRequestRowProps) {
  if (!pullRequest.inbox) {
    return <DevelopmentPullRequestRow pullRequest={pullRequest.summary} showRepository={rest.showRepository} />
  }

  return <InboxPullRequestRow pullRequest={{ ...pullRequest, inbox: pullRequest.inbox }} {...rest} />
}, (previous, next) => (
  // The row's pull request is rebuilt whenever its list is, so compare what it holds.
  previous.pullRequest.summary === next.pullRequest.summary
  && previous.pullRequest.inbox === next.pullRequest.inbox
  && previous.showRepository === next.showRepository
  && previous.currentUserId === next.currentUserId
  && previous.actions === next.actions
  && previous.reloading === next.reloading
))
