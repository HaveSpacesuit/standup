import type { TeamPullRequest } from '../../../ado/teamPullRequestInboxApi'
import { areNonCommentChecksPassing, hasFailingReviewCheck } from './teamPullRequestViews'

export const PR_REVIEW_WAITS_STORAGE_KEY = 'standup:pr-review-waits'
// A PR that stops loading, such as one completed or only in another team's queue, keeps its wait this long.
const KEEP_UNLOADED_WAIT_MS = 30 * 24 * 60 * 60 * 1000

/**
 * "Wait for more updates" on one PR: its newest update the user had seen, by server time, when they chose to wait,
 * whether required checks were failing then, and the mention of the user they had seen, if any.
 */
export type PullRequestReviewWait = { updatedAt: string; savedAt: number; checksFailing?: true; mentionedAt?: string }
export type PullRequestReviewWaits = Readonly<Record<string, PullRequestReviewWait>>

type ReviewWaitTarget = Pick<TeamPullRequest, 'id' | 'repositoryId' | 'repositoryName'>

export function pullRequestReviewWaitKey(pr: ReviewWaitTarget): string {
  return `${(pr.repositoryId || pr.repositoryName).toLowerCase()}:${pr.id}`
}

function parseWaits(value: unknown): PullRequestReviewWaits {
  if (!value || typeof value !== 'object') return {}
  return Object.fromEntries(Object.entries(value).flatMap(([key, wait]) => {
    const fields = (wait ?? {}) as Record<string, unknown>
    // Waits saved before any PR could be waited on called the update answeredAt.
    const updatedAt = fields.updatedAt ?? fields.answeredAt
    const { savedAt, mentionedAt } = fields
    return typeof updatedAt === 'string' && Number.isFinite(Date.parse(updatedAt)) && typeof savedAt === 'number'
      ? [[key, {
        updatedAt,
        savedAt,
        ...(fields.checksFailing === true ? { checksFailing: true } : {}),
        ...(typeof mentionedAt === 'string' && Number.isFinite(Date.parse(mentionedAt)) ? { mentionedAt } : {}),
      }]]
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

/**
 * Starts waiting on a PR the user has caught up on: anything newer than its latest update ends the wait, and so do
 * required checks passing when some were failing.
 */
export function addPullRequestReviewWait(
  waits: PullRequestReviewWaits,
  pr: TeamPullRequest,
  now = Date.now(),
): PullRequestReviewWaits {
  const updatedAt = pr.currentUserFeedback?.updatedAt
  if (!updatedAt) return waits
  const { mentionedAt } = pr.currentUserFeedback!
  const wait: PullRequestReviewWait = {
    updatedAt,
    savedAt: now,
    ...(hasFailingReviewCheck(pr) ? { checksFailing: true } : {}),
    ...(mentionedAt ? { mentionedAt } : {}),
  }
  return { ...waits, [pullRequestReviewWaitKey(pr)]: wait }
}

export function removePullRequestReviewWait(waits: PullRequestReviewWaits, pr: ReviewWaitTarget): PullRequestReviewWaits {
  const key = pullRequestReviewWaitKey(pr)
  return key in waits ? Object.fromEntries(Object.entries(waits).filter(([waitKey]) => waitKey !== key)) : waits
}

/**
 * Nothing has updated the PR or mentioned the user since they chose to wait, the user hasn't commented or voted since
 * (that waits on the author by itself), and checks that were failing then still aren't passing.
 */
function waitHolds(pr: TeamPullRequest, wait: PullRequestReviewWait): boolean {
  const feedback = pr.currentUserFeedback
  return feedback?.updatedAt !== undefined
    && feedback.state !== 'awaiting-author'
    && Date.parse(feedback.updatedAt) <= Date.parse(wait.updatedAt)
    && !(feedback.mentionedAt && Date.parse(feedback.mentionedAt) > (wait.mentionedAt ? Date.parse(wait.mentionedAt) : -Infinity))
    && !(wait.checksFailing && areNonCommentChecksPassing(pr))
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
 * Forgets waits that a newer update, the user's own comment or vote, or checks passing again have replaced, and waits on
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
