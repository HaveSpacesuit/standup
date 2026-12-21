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

const PUBLISHED_COMMENT = /published the pull request\.?$/i

/** The times a draft was published, from the system comments Azure DevOps leaves in its draft-update threads. */
function readPublishTimes(thread: PullRequestThreadApiResponse): string[] {
  if (readProperty(thread, 'CodeReviewThreadType') !== 'IsDraftUpdate') return []
  return (thread.comments ?? []).flatMap((comment) => {
    const at = comment.publishedDate ?? thread.publishedDate
    return at && PUBLISHED_COMMENT.test(comment.content?.trim() ?? '') ? [at] : []
  })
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
      for (const at of readPublishTimes(thread)) consider({ kind: 'published', at })
    }

    for (const comment of thread.comments ?? []) {
      if (comment.commentType === 'text' && !comment.isDeleted) {
        consider({ kind: 'commented', at: comment.publishedDate, actorName: comment.author?.displayName?.trim() || undefined })
      }
    }
  }
  return latest?.activity
}

/** What a PR's author did to it, for their standup: when they published it and when they last pushed to it since. */
export type AuthorPullRequestActivity = {
  /** The latest draft publish, or the creation of a PR that was never a draft. Absent while the PR is a draft. */
  publishedAt?: string
  /** The author's latest push after publishing. Pushes while the PR was a draft are not announced. */
  pushedAt?: string
}

/**
 * The author's own moves on their PR: publishing it, and pushing changes after that. Other people's pushes, votes and
 * comments are not the author's activity, so they are left out.
 */
export function resolveAuthorPullRequestActivity(
  threads: readonly PullRequestThreadApiResponse[],
  authorId: string,
  pullRequest: { isDraft?: boolean; creationDate?: string },
): AuthorPullRequestActivity {
  if (pullRequest.isDraft) return {}
  const author = authorId.toLowerCase()
  const live = threads.filter((thread) => !thread.isDeleted)
  const latest = (times: readonly (string | undefined)[]) =>
    times.reduce<string | undefined>((newest, at) => (timeOf(at) > timeOf(newest) ? at : newest), undefined)

  const publishedAt = latest([...live.flatMap(readPublishTimes), pullRequest.creationDate])
  const pushedAt = latest(live.flatMap((thread) =>
    readProperty(thread, 'CodeReviewThreadType') === 'RefUpdate'
      && readProperty(thread, 'CodeReviewRefUpdatedByTfId')?.toLowerCase() === author
      && timeOf(thread.publishedDate) > timeOf(publishedAt)
      ? [thread.publishedDate]
      : []))
  return { ...(publishedAt ? { publishedAt } : {}), ...(pushedAt ? { pushedAt } : {}) }
}

export type ReviewerFeedback = {
  /** Open (active or pending) threads the reviewer commented in. */
  openThreadCount: number
  /**
   * Open threads the reviewer didn't comment in whose latest comment isn't the author's, so they wait on the author.
   * Others' threads the author answered last, or only the author commented in, aren't counted. Absent when there are none.
   */
  authorTurnThreadCount?: number
  /**
   * The latest @mention of the reviewer by someone else in an open thread, when it is newer than the reviewer's latest
   * comment, vote, or push.
   */
  mentionedAt?: string
  /** The PR's latest draft publish, or its creation when it was never a draft. */
  publishedAt?: string
  /**
   * `awaiting-author`: nothing has happened since the reviewer's latest comment or Wait for author or Reject vote.
   * `updated`: since then, someone else pushed, the author commented, or someone replied in a thread the reviewer commented in.
   * Absent when the reviewer has no open threads or blocking vote, or when their latest feedback has no readable time.
   */
  state?: 'awaiting-author' | 'updated'
  /**
   * The newest push by someone other than the reviewer, comment by the author, or reply in a thread the reviewer
   * commented in, as the server recorded it, or the PR's creation when there is none. Absent when neither has a readable time.
   */
  updatedAt?: string
  /**
   * Set by the Pull requests page when the user chose "Wait for more updates" after `updatedAt`: the state reads
   * `awaiting-author` until something newer happens.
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
 * Whether a reviewer's open feedback is still waiting on the author, and when the PR last changed for them. Resolving the
 * reviewer's threads ends that feedback; a push, an author comment anywhere, or any reply in the reviewer's threads answers it.
 */
export function resolveReviewerFeedback(
  threads: readonly PullRequestThreadApiResponse[],
  reviewer: { id: string; vote: number },
  authorId?: string,
  createdAt?: string,
): ReviewerFeedback {
  const reviewerId = reviewer.id.toLowerCase()
  const author = authorId?.toLowerCase()
  const isReviewer = (id: string | undefined) => id?.toLowerCase() === reviewerId
  const live = threads.filter((thread) => !thread.isDeleted)

  // Azure DevOps stores an @mention in the comment text as @<identity id>.
  const mention = `@<${reviewerId}>`
  let openThreadCount = 0
  let authorTurnThreadCount = 0
  let reviewedAt = Number.NEGATIVE_INFINITY
  let activeAt = Number.NEGATIVE_INFINITY
  let mentionedAt = Number.NEGATIVE_INFINITY
  for (const thread of live) {
    const comments = textComments(thread)
    const own = comments.filter((comment) => isReviewer(comment.author?.id))
    if (OPEN_THREAD_STATUSES.has(thread.status?.toLowerCase() ?? '')) {
      if (own.length) openThreadCount++
      else if (comments.length) {
        const latest = comments.reduce((newest, comment) => (timeOf(comment.publishedDate) >= timeOf(newest.publishedDate) ? comment : newest))
        if (author === undefined || latest.author?.id?.toLowerCase() !== author) authorTurnThreadCount++
      }
      for (const comment of comments) {
        if (!isReviewer(comment.author?.id) && comment.content?.toLowerCase().includes(mention)) {
          mentionedAt = Math.max(mentionedAt, timeOf(comment.publishedDate))
        }
      }
    }
    for (const comment of own) reviewedAt = Math.max(reviewedAt, timeOf(comment.publishedDate))
    const threadType = readProperty(thread, 'CodeReviewThreadType')
    if (threadType === 'VoteUpdate' && isReviewer(readProperty(thread, 'CodeReviewVotedByTfId'))) {
      activeAt = Math.max(activeAt, timeOf(thread.publishedDate))
      if (reviewer.vote < 0 && Number(readProperty(thread, 'CodeReviewVoteResult')) < 0) {
        reviewedAt = Math.max(reviewedAt, timeOf(thread.publishedDate))
      }
    }
    if (threadType === 'RefUpdate' && isReviewer(readProperty(thread, 'CodeReviewRefUpdatedByTfId'))) {
      activeAt = Math.max(activeAt, timeOf(thread.publishedDate))
    }
  }
  activeAt = Math.max(activeAt, reviewedAt)
  const publishedAt = Math.max(timeOf(createdAt), ...live.flatMap(readPublishTimes).map(timeOf))
  let updatedAt = timeOf(createdAt)
  for (const thread of live) {
    if (readProperty(thread, 'CodeReviewThreadType') === 'RefUpdate' && !isReviewer(readProperty(thread, 'CodeReviewRefUpdatedByTfId'))) {
      updatedAt = Math.max(updatedAt, timeOf(thread.publishedDate))
    }
    const comments = textComments(thread)
    const reviewerThread = comments.some((comment) => isReviewer(comment.author?.id))
    for (const comment of comments) {
      const commenter = comment.author?.id?.toLowerCase()
      if (commenter !== reviewerId && (reviewerThread || (author !== undefined && commenter === author))) {
        updatedAt = Math.max(updatedAt, timeOf(comment.publishedDate))
      }
    }
  }
  const updated = {
    ...(authorTurnThreadCount ? { authorTurnThreadCount } : {}),
    ...(Number.isFinite(mentionedAt) && mentionedAt > activeAt ? { mentionedAt: new Date(mentionedAt).toISOString() } : {}),
    ...(Number.isFinite(publishedAt) ? { publishedAt: new Date(publishedAt).toISOString() } : {}),
    ...(Number.isFinite(updatedAt) ? { updatedAt: new Date(updatedAt).toISOString() } : {}),
  }
  if ((!openThreadCount && reviewer.vote >= 0) || !Number.isFinite(reviewedAt)) return { openThreadCount, ...updated }
  return updatedAt > reviewedAt
    ? { openThreadCount, state: 'updated', ...updated }
    : { openThreadCount, state: 'awaiting-author', ...updated }
}
