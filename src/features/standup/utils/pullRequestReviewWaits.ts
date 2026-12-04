import type { TeamPullRequest } from '../../../ado/teamPullRequestInboxApi'

export const PR_REVIEW_WAITS_STORAGE_KEY = 'standup:pr-review-waits'
// A PR that stops loading, such as one completed or only in another team's queue, keeps its wait this long.
const KEEP_UNLOADED_WAIT_MS = 30 * 24 * 60 * 60 * 1000

/** "Wait for more updates" on one PR: the newest answer the user had seen, by server time, and when they chose to wait. */
export type PullRequestReviewWait = { answeredAt: string; savedAt: number }
export type PullRequestReviewWaits = Readonly<Record<string, PullRequestReviewWait>>

type ReviewWaitTarget = Pick<TeamPullRequest, 'id' | 'repositoryId' | 'repositoryName'>

export function pullRequestReviewWaitKey(pr: ReviewWaitTarget): string {
  return `${(pr.repositoryId || pr.repositoryName).toLowerCase()}:${pr.id}`
}

function parseWaits(value: unknown): PullRequestReviewWaits {
  if (!value || typeof value !== 'object') return {}
  return Object.fromEntries(Object.entries(value).flatMap(([key, wait]) => {
    const { answeredAt, savedAt } = (wait ?? {}) as Record<string, unknown>
    return typeof answeredAt === 'string' && Number.isFinite(Date.parse(answeredAt)) && typeof savedAt === 'number'
      ? [[key, { answeredAt, savedAt }]]
      : []
  }))
}

export function loadPullRequestReviewWaits(): PullRequestReviewWaits {
  try {
    return parseWaits(JSON.parse(localStorage.getItem(PR_REVIEW_WAITS_STORAGE_KEY) ?? '{}'))
  } catch {
    return {}
  }
}

export function savePullRequestReviewWaits(waits: PullRequestReviewWaits): void {
  try {
    localStorage.setItem(PR_REVIEW_WAITS_STORAGE_KEY, JSON.stringify(waits))
  } catch {
    // The wait still applies until the page reloads; it just isn't remembered.
  }
}

/** Starts waiting on a PR whose answers the user has caught up on; anything newer than them ends the wait. */
export function addPullRequestReviewWait(
  waits: PullRequestReviewWaits,
  pr: ReviewWaitTarget & Pick<TeamPullRequest, 'currentUserFeedback'>,
  now = Date.now(),
): PullRequestReviewWaits {
  const answeredAt = pr.currentUserFeedback?.answeredAt
  return answeredAt ? { ...waits, [pullRequestReviewWaitKey(pr)]: { answeredAt, savedAt: now } } : waits
}

export function removePullRequestReviewWait(waits: PullRequestReviewWaits, pr: ReviewWaitTarget): PullRequestReviewWaits {
  const key = pullRequestReviewWaitKey(pr)
  return key in waits ? Object.fromEntries(Object.entries(waits).filter(([waitKey]) => waitKey !== key)) : waits
}

// Nothing has answered the user's feedback since the answers they had seen when they chose to wait.
function waitHolds(pr: TeamPullRequest, wait: PullRequestReviewWait): boolean {
  const feedback = pr.currentUserFeedback
  return feedback?.state === 'updated' && feedback.answeredAt !== undefined
    && Date.parse(feedback.answeredAt) <= Date.parse(wait.answeredAt)
}

/** Shows each PR the user chose to wait on as still waiting on the author, leaving every other PR object as it was. */
export function applyPullRequestReviewWaits(items: readonly TeamPullRequest[], waits: PullRequestReviewWaits): readonly TeamPullRequest[] {
  if (!Object.keys(waits).length) return items
  return items.map((pr) => {
    const wait = waits[pullRequestReviewWaitKey(pr)]
    return wait && waitHolds(pr, wait)
      ? { ...pr, currentUserFeedback: { ...pr.currentUserFeedback!, state: 'awaiting-author', waitingForMoreUpdates: true } }
      : pr
  })
}

/**
 * Forgets waits that a newer answer, the user's own comment or vote, or resolved threads have replaced, and waits on
 * PRs that haven't loaded for 30 days. A PR whose threads could not be read keeps its wait.
 */
export function prunePullRequestReviewWaits(
  waits: PullRequestReviewWaits,
  items: readonly TeamPullRequest[],
  now = Date.now(),
): PullRequestReviewWaits {
  const loaded = new Map(items.map((pr) => [pullRequestReviewWaitKey(pr), pr]))
  const kept = Object.entries(waits).filter(([key, wait]) => {
    const pr = loaded.get(key)
    if (!pr) return now - wait.savedAt < KEEP_UNLOADED_WAIT_MS
    return pr.activityUnavailable === true || waitHolds(pr, wait)
  })
  return kept.length === Object.keys(waits).length ? waits : Object.fromEntries(kept)
}
