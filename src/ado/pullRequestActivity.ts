import { parseIsoDate } from './adoShared'

type ThreadProperty = { $value?: unknown } | undefined

export type PullRequestThreadApiResponse = {
  publishedDate?: string
  isDeleted?: boolean
  /** active, pending, fixed, wontFix, closed, byDesign, or unknown; system threads usually have none. */
  status?: string
  properties?: Record<string, ThreadProperty>
  comments?: Array<{
    publishedDate?: string
    content?: string
    commentType?: string
    isDeleted?: boolean
    author?: { id?: string; displayName?: string }
  }>
}

type ThreadComment = NonNullable<PullRequestThreadApiResponse['comments']>[number]

export type PullRequestActivityKind = 'pushed' | 'approved' | 'waiting' | 'rejected' | 'commented' | 'published'

export type PullRequestActivity = {
  kind: PullRequestActivityKind
  at: string
  actorName?: string
  /** The reviewer's vote, for approved, waiting, and rejected. */
  vote?: number
}

function readProperty(thread: PullRequestThreadApiResponse, key: string): string | undefined {
  const value = thread.properties?.[key]?.$value
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  return String(value).trim() || undefined
}

function voteKind(vote: number): PullRequestActivityKind | undefined {
  if (vote > 0) return 'approved'
  if (vote === -5) return 'waiting'
  return vote === -10 ? 'rejected' : undefined
}

/**
 * The newest push, review vote, comment, or draft publish in a PR's threads. Other system events
 * (reviewer changes, merge attempts, policy updates) and vote resets are not author or reviewer activity.
 */
export function resolveLatestPullRequestActivity(threads: readonly PullRequestThreadApiResponse[]): PullRequestActivity | undefined {
  let latest: { activity: PullRequestActivity; time: number } | undefined
  const consider = (activity: Omit<PullRequestActivity, 'at'> & { at?: string }) => {
    const time = parseIsoDate(activity.at)
    if (time === null || (latest && latest.time >= time)) return
    latest = { activity: { ...activity, at: activity.at! }, time }
  }

  for (const thread of threads) {
    if (thread.isDeleted) continue
    const threadType = readProperty(thread, 'CodeReviewThreadType')
    if (threadType === 'RefUpdate') {
      consider({ kind: 'pushed', at: thread.publishedDate, actorName: readProperty(thread, 'CodeReviewRefUpdatedByDisplayName') })
    } else if (threadType === 'VoteUpdate') {
      const vote = Number(readProperty(thread, 'CodeReviewVoteResult'))
      const kind = Number.isFinite(vote) ? voteKind(vote) : undefined
      if (kind) consider({ kind, vote, at: thread.publishedDate, actorName: readProperty(thread, 'CodeReviewVotedByDisplayName') })
    } else if (threadType === 'IsDraftUpdate') {
      for (const comment of thread.comments ?? []) {
        if (/published the pull request\.?$/i.test(comment.content?.trim() ?? '')) {
          consider({ kind: 'published', at: comment.publishedDate ?? thread.publishedDate })
        }
      }
    }

    for (const comment of thread.comments ?? []) {
      if (comment.commentType === 'text' && !comment.isDeleted) {
        consider({ kind: 'commented', at: comment.publishedDate, actorName: comment.author?.displayName?.trim() || undefined })
      }
    }
  }
  return latest?.activity
}

export type ReviewerFeedback = {
  /** Open (active or pending) threads the reviewer commented in. */
  openThreadCount: number
  /**
   * `awaiting-author`: nothing has happened since the reviewer's latest comment or Wait for author or Reject vote.
   * `updated`: since then, someone else pushed, the author commented, or someone replied in a thread the reviewer commented in.
   * Absent when the reviewer has no open threads or blocking vote, or when their latest feedback has no readable time.
   */
  state?: 'awaiting-author' | 'updated'
  /** When `updated`, the time of the newest of those answers, as the server recorded it. */
  answeredAt?: string
  /**
   * Set by the Pull requests page when the user chose "Wait for more updates" after `answeredAt`: the state reads
   * `awaiting-author` until something newer answers them.
   */
  waitingForMoreUpdates?: boolean
}

const OPEN_THREAD_STATUSES = new Set(['active', 'pending'])

function textComments(thread: PullRequestThreadApiResponse): ThreadComment[] {
  return (thread.comments ?? []).filter((comment) => comment.commentType === 'text' && !comment.isDeleted)
}

function timeOf(value: string | undefined): number {
  return parseIsoDate(value) ?? Number.NEGATIVE_INFINITY
}

/**
 * Whether a reviewer's open feedback is still waiting on the author. Resolving the reviewer's threads ends that
 * feedback; a push, an author comment anywhere, or any reply in the reviewer's threads answers it.
 */
export function resolveReviewerFeedback(
  threads: readonly PullRequestThreadApiResponse[],
  reviewer: { id: string; vote: number },
  authorId?: string,
): ReviewerFeedback {
  const reviewerId = reviewer.id.toLowerCase()
  const author = authorId?.toLowerCase()
  const isReviewer = (id: string | undefined) => id?.toLowerCase() === reviewerId
  const live = threads.filter((thread) => !thread.isDeleted)

  let openThreadCount = 0
  let reviewedAt = Number.NEGATIVE_INFINITY
  for (const thread of live) {
    const own = textComments(thread).filter((comment) => isReviewer(comment.author?.id))
    if (own.length && OPEN_THREAD_STATUSES.has(thread.status?.toLowerCase() ?? '')) openThreadCount++
    for (const comment of own) reviewedAt = Math.max(reviewedAt, timeOf(comment.publishedDate))
    if (reviewer.vote < 0
      && readProperty(thread, 'CodeReviewThreadType') === 'VoteUpdate'
      && isReviewer(readProperty(thread, 'CodeReviewVotedByTfId'))
      && Number(readProperty(thread, 'CodeReviewVoteResult')) < 0) {
      reviewedAt = Math.max(reviewedAt, timeOf(thread.publishedDate))
    }
  }
  if ((!openThreadCount && reviewer.vote >= 0) || !Number.isFinite(reviewedAt)) return { openThreadCount }

  let answeredAt = Number.NEGATIVE_INFINITY
  for (const thread of live) {
    if (readProperty(thread, 'CodeReviewThreadType') === 'RefUpdate' && !isReviewer(readProperty(thread, 'CodeReviewRefUpdatedByTfId'))) {
      answeredAt = Math.max(answeredAt, timeOf(thread.publishedDate))
    }
    const comments = textComments(thread)
    const reviewerThread = comments.some((comment) => isReviewer(comment.author?.id))
    for (const comment of comments) {
      const commenter = comment.author?.id?.toLowerCase()
      if (commenter !== reviewerId && (reviewerThread || (author !== undefined && commenter === author))) {
        answeredAt = Math.max(answeredAt, timeOf(comment.publishedDate))
      }
    }
  }
  return answeredAt > reviewedAt
    ? { openThreadCount, state: 'updated', answeredAt: new Date(answeredAt).toISOString() }
    : { openThreadCount, state: 'awaiting-author' }
}
