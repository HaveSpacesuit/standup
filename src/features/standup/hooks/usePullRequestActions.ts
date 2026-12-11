import { useState } from 'react'
import type { PullRequestCompletion, TeamPullRequest } from '../../../ado/queryEngine'
import type { QueueableCheck } from '../components/pullRequestTableDisplay'

export type QueueOutcome = {
  queued: QueueableCheck[]
  failed: Array<{ check: QueueableCheck; message: string }>
}

export type QueueValidation = (pr: TeamPullRequest, checks: readonly QueueableCheck[]) => Promise<QueueOutcome>
export type PublishDraft = (pr: TeamPullRequest) => Promise<void>

/** "Queue validation" for an expired check, "Re-run validation" when every one failed; the count names several. */
export function getQueueLabel(checks: readonly QueueableCheck[]): string {
  const verb = checks.every((check) => check.kind === 'failed') ? 'Re-run' : 'Queue'
  return checks.length === 1 ? `${verb} validation` : `${verb} ${checks.length} validations`
}

type UsePullRequestActionsOptions = {
  pr: TeamPullRequest
  /** The validations the user may queue or run again. */
  queueChecks: readonly QueueableCheck[]
  /** The pull request meets every requirement and merges cleanly, so the user may complete it. */
  completable: boolean
  onQueue: QueueValidation
  onPublish: PublishDraft
}

/**
 * The state of a pull request's quick actions: queueing validations, publishing a draft and completing, with what each
 * confirmation dialog shows. The pull requests page and the assignments page lay the buttons out their own way.
 */
export function usePullRequestActions({ pr, queueChecks, completable, onQueue, onPublish }: UsePullRequestActionsOptions) {
  const [queuedIds, setQueuedIds] = useState<readonly string[]>([])
  const [dialogChecks, setDialogChecks] = useState<QueueableCheck[] | null>(null)
  const [queueing, setQueueing] = useState(false)
  const [queueError, setQueueError] = useState<string | null>(null)
  const [publishDialogOpen, setPublishDialogOpen] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [publishError, setPublishError] = useState<string | null>(null)
  // The row keeps showing the draft until its reload after publishing lands.
  const [published, setPublished] = useState(false)
  const [completeDialogOpen, setCompleteDialogOpen] = useState(false)
  // A completed PR leaves the list when its row reloads, but a queued completion stays active while Azure DevOps merges it.
  const [completion, setCompletion] = useState<PullRequestCompletion | null>(null)
  // A queued check can still read as expired until Azure DevOps re-evaluates it; don't offer it twice.
  const queueable = queueChecks.filter((check) => !queuedIds.includes(check.evaluationId))
  const canComplete = completable && !completion

  const closeQueueDialog = () => {
    setDialogChecks(null)
    setQueueError(null)
  }

  const closePublishDialog = () => {
    setPublishDialogOpen(false)
    setPublishError(null)
  }

  const confirmPublish = async () => {
    setPublishing(true)
    setPublishError(null)
    try {
      await onPublish(pr)
      setPublished(true)
      setPublishDialogOpen(false)
    } catch (reason) {
      setPublishError(reason instanceof Error ? reason.message : 'Unable to publish the draft.')
    } finally {
      setPublishing(false)
    }
  }

  const confirmQueue = async () => {
    if (!dialogChecks) return
    setQueueing(true)
    setQueueError(null)
    try {
      const outcome = await onQueue(pr, dialogChecks)
      setQueuedIds((ids) => [...ids, ...outcome.queued.map((check) => check.evaluationId)])
      if (outcome.failed.length) {
        setDialogChecks(outcome.failed.map((failure) => failure.check))
        setQueueError(outcome.failed.map((failure) => `${failure.check.name}: ${failure.message}`).join(' '))
      } else {
        setDialogChecks(null)
      }
    } catch (reason) {
      setQueueError(reason instanceof Error ? reason.message : 'Unable to queue validation.')
    } finally {
      setQueueing(false)
    }
  }

  return {
    queueable,
    queued: queueChecks.length > queueable.length,
    queueLabel: getQueueLabel(queueable),
    canPublish: pr.isDraft && !published,
    showPublished: pr.isDraft && published,
    canComplete,
    completion,
    openQueue: () => {
      setQueueError(null)
      setDialogChecks([...queueable])
    },
    openPublish: () => {
      setPublishError(null)
      setPublishDialogOpen(true)
    },
    openComplete: () => setCompleteDialogOpen(true),
    dialogs: {
      queue: dialogChecks ? { checks: dialogChecks, busy: queueing, error: queueError, confirm: confirmQueue, close: closeQueueDialog } : null,
      publish: publishDialogOpen ? { busy: publishing, error: publishError, confirm: confirmPublish, close: closePublishDialog } : null,
      // A reload that finds a newer push, a new vote, or a failing check closes the dialog along with the button.
      complete: completeDialogOpen && canComplete
        ? {
            close: () => setCompleteDialogOpen(false),
            completed: (result: PullRequestCompletion) => {
              setCompletion(result)
              setCompleteDialogOpen(false)
            },
          }
        : null,
    },
  }
}

export type PullRequestActionDialogState = ReturnType<typeof usePullRequestActions>['dialogs']
