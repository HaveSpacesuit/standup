import { parseIsoDate } from './adoShared'

type ThreadProperty = { $value?: unknown } | undefined

export type PullRequestThreadApiResponse = {
  publishedDate?: string
  isDeleted?: boolean
  properties?: Record<string, ThreadProperty>
  comments?: Array<{
    publishedDate?: string
    content?: string
    commentType?: string
    isDeleted?: boolean
    author?: { displayName?: string }
  }>
}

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
