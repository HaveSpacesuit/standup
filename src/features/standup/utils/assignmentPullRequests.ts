import { isPullRequestReviewSatisfied } from '../../../ado/pullRequestReview'
import type { TeamPullRequest } from '../../../ado/teamPullRequestInboxApi'
import type { WorkItemPullRequestSummary } from '../../../ado/types'
import type { QueueableCheck } from '../components/pullRequestTableDisplay'
import type { AssignmentRow } from './myAssignments'

/** One of a work item's pull requests as the assignments page shows it. */
export type AssignmentPullRequest = {
  summary: WorkItemPullRequestSummary
  /** The pull request inbox's copy of it, which the quick actions need; absent when the inbox does not list it. */
  inbox?: TeamPullRequest
}

/** Identifies a pull request: IDs repeat across repositories. */
export function getPullRequestKey(pullRequest: { id: number; repositoryId?: string }): string {
  return `${pullRequest.repositoryId?.toLowerCase() ?? ''}:${pullRequest.id}`
}

/** The inbox's pull requests by the work items they link to, which is how the board's rows find theirs. */
export function groupPullRequestsByWorkItem(pullRequests: readonly TeamPullRequest[]): Map<number, TeamPullRequest[]> {
  const byWorkItem = new Map<number, TeamPullRequest[]>()
  for (const pullRequest of pullRequests) {
    for (const { id } of pullRequest.linkedWorkItems) {
      byWorkItem.set(id, [...(byWorkItem.get(id) ?? []), pullRequest])
    }
  }
  return byWorkItem
}

/**
 * The pull requests to show for a work item: the board's open ones, read from the inbox's fresher copy when it lists
 * them, then the item's drafts, which the board leaves out. The board decides what is open, so a pull request the inbox
 * has not yet dropped after it merged is not shown.
 */
export function getAssignmentPullRequests(
  boardPullRequests: readonly WorkItemPullRequestSummary[],
  inboxPullRequests: readonly TeamPullRequest[] | undefined,
): AssignmentPullRequest[] {
  const inbox = new Map((inboxPullRequests ?? []).map((pullRequest) => [getPullRequestKey(pullRequest), pullRequest]))
  const shown = boardPullRequests.map((summary): AssignmentPullRequest => {
    const match = inbox.get(getPullRequestKey(summary))
    return match ? { summary: match.summary, inbox: match } : { summary }
  })
  const listed = new Set(boardPullRequests.map(getPullRequestKey))
  const drafts = (inboxPullRequests ?? []).filter((pullRequest) => pullRequest.isDraft && !listed.has(getPullRequestKey(pullRequest)))
  return [...shown, ...drafts.map((pullRequest): AssignmentPullRequest => ({ summary: pullRequest.summary, inbox: pullRequest }))]
}

/**
 * The rows with the unpublished drafts the inbox lists for each item counted in, so a row whose only pull request is a
 * draft is not told to open one. The board leaves drafts out, and its linked count includes them. Rows without a draft
 * come back as they were.
 */
export function countDraftPullRequests(
  rows: readonly AssignmentRow[],
  inboxPullRequests: ReadonlyMap<number, readonly TeamPullRequest[]>,
): AssignmentRow[] {
  return rows.map((row) => {
    const drafts = getAssignmentPullRequests(row.openPullRequests, inboxPullRequests.get(row.item.id)).length - row.openPullRequests.length
    if (drafts <= 0 || row.draftPullRequestCount === drafts) {
      return row
    }

    return { ...row, draftPullRequestCount: drafts, otherPullRequestCount: Math.max(row.otherPullRequestCount - drafts, 0) }
  })
}

/**
 * The required validations that are all that stands between the pull request and completing it, so re-running them is
 * the move to make: an expired pass is queued again and a failed check is run again. Empty when anything else is in the
 * way: a draft, open comments, a missing approval or a rejection, a merge conflict, a check still running, or a failure
 * that can't be run again.
 */
export function getSoleBlockerChecks(pullRequest: TeamPullRequest): QueueableCheck[] {
  const checks = pullRequest.summary.checks
  if (pullRequest.isDraft || !checks || checks.state === 'unavailable') {
    return []
  }

  if (pullRequest.mergeStatus !== 'succeeded' || !pullRequest.lastMergeSourceCommitId || !isPullRequestReviewSatisfied(pullRequest.summary)) {
    return []
  }

  const rerun: QueueableCheck[] = []
  for (const check of checks.checks) {
    if (check.optional || check.state === 'skipped') {
      continue
    }

    const expired = check.expired && (check.state === 'passing' || check.state === 'pending')
    if (!expired && check.state === 'passing') {
      continue
    }

    // A running check or a failed policy with no build behind it, such as an open comment, only time or a person fixes.
    if (!(expired || check.state === 'failing') || !check.evaluationId || check.buildId === undefined) {
      return []
    }

    rerun.push({ name: check.name, evaluationId: check.evaluationId, kind: expired ? 'expired' : 'failed' })
  }

  return rerun
}
