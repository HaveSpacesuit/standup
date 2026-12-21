import type { TeamPullRequest } from '../../../ado/teamPullRequestInboxApi'

export const PULL_REQUEST_VIEWS = ['team', 'my-pull-requests', 'ready-for-me'] as const
export type PullRequestView = (typeof PULL_REQUEST_VIEWS)[number]
export type PullRequestAttentionFacet = 'validation' | 'stale' | 'no-reviewers' | 'first-review' | 'ready-for-you' | 'mentioned' | 'needs-input'

/** Each view's Needs attention chips, leaving out any that can never match there. */
export const PULL_REQUEST_VIEW_FACETS: Record<PullRequestView, readonly PullRequestAttentionFacet[]> = {
  team: ['validation', 'stale', 'no-reviewers', 'first-review', 'ready-for-you', 'mentioned', 'needs-input'],
  // Nobody reviews their own PRs, and mentions there are the author's feedback.
  'my-pull-requests': ['validation', 'stale', 'no-reviewers', 'first-review'],
  // Every PR in To review has the user as a reviewer.
  'ready-for-me': ['validation', 'stale', 'first-review', 'ready-for-you', 'mentioned', 'needs-input'],
}

/** The chip a view starts with until one is chosen there. */
export const DEFAULT_PULL_REQUEST_FACETS: Record<PullRequestView, PullRequestAttentionFacet | null> = {
  team: null,
  'my-pull-requests': null,
  'ready-for-me': 'ready-for-you',
}

const STALE_AFTER_DAYS = 14
/** How long a check fails, or a PR waits for its first vote, before a reviewer's input could help. */
export const NEEDS_INPUT_AFTER_DAYS = 3
const DAY_MS = 24 * 60 * 60 * 1000
export const COMMENT_REQUIREMENTS_POLICY_TYPE = 'comment requirements'
// These policies fail on routine author follow-up (open comments, missing links), not environment or pipeline health.
const AUTHOR_PROCESS_POLICY_TYPES = new Set([COMMENT_REQUIREMENTS_POLICY_TYPE, 'work item linking'])

/**
 * Unknown, pending, and failing checks never count as passing; a run that passed and then expired does.
 * `ignoreComments` skips Comment requirements policies, which unresolved review threads fail.
 */
function areRequiredChecksPassing(pr: TeamPullRequest, { ignoreComments = false } = {}): boolean {
  const checks = pr.summary.checks
  if (!checks || checks.state === 'unavailable') return false
  return checks.checks.every((check) =>
    check.optional || check.state === 'passing' || check.state === 'skipped'
    || (ignoreComments && check.policyType === COMMENT_REQUIREMENTS_POLICY_TYPE),
  )
}

function isWaitingForFirstReview(pr: TeamPullRequest): boolean {
  return !pr.isDraft
    && pr.reviewers.every((reviewer) => reviewer.vote === 0)
    && areRequiredChecksPassing(pr)
}

/** Required checks other than Comment requirements pass, which ends a wait chosen while one was failing. */
export function areNonCommentChecksPassing(pr: TeamPullRequest): boolean {
  return areRequiredChecksPassing(pr, { ignoreComments: true })
}

/** A required check other than Comment requirements is failing. */
export function hasFailingReviewCheck(pr: TeamPullRequest): boolean {
  return pr.summary.checks?.checks.some((check) =>
    !check.optional && check.state === 'failing' && check.policyType !== COMMENT_REQUIREMENTS_POLICY_TYPE,
  ) ?? false
}

/**
 * To review: someone else's published PR that has the user as a reviewer, directly or through the configured team or
 * one of their groups that hasn't voted yet, and that the user hasn't approved. A Wait for author or Reject vote keeps it.
 */
export function isAwaitingCurrentUserReview(pr: TeamPullRequest, userId?: string): boolean {
  if (!userId || !pr.author?.id || pr.isDraft) return false
  const user = userId.toLowerCase()
  if (pr.author.id.toLowerCase() === user) return false
  const own = pr.reviewers.find((reviewer) => !reviewer.isContainer && reviewer.id.toLowerCase() === user)
  if (own) return own.vote <= 0
  return pr.reviewers.some((reviewer) => reviewer.vote === 0
    && (reviewer.assignedToConfiguredTeam === true || (reviewer.isContainer && reviewer.assignedToCurrentUserGroup === true)))
}

/**
 * Worth opening now: any open threads or Wait for author/Reject vote of the user's have had a push, an author comment,
 * or a reply since, and every required check passes (an expired pass counts; reviewer policies are tracked separately).
 * A failing Comment requirements policy only counts while an open thread waits on the author, or while the threads
 * can't be read: other people's threads the author answered last, or the author's own notes, don't hold a PR back.
 */
export function isReadyForCurrentUser(pr: TeamPullRequest, userId?: string): boolean {
  const feedback = pr.currentUserFeedback
  const commentsAnswered = !pr.activityUnavailable && feedback?.state !== 'awaiting-author' && !feedback?.authorTurnThreadCount
  return isAwaitingCurrentUserReview(pr, userId)
    && areRequiredChecksPassing(pr, { ignoreComments: commentsAnswered })
    && feedback?.state !== 'awaiting-author'
}

/** Someone else @mentioned the user on another author's published PR since the user's latest comment, vote, or push. */
export function isMentioningCurrentUser(pr: TeamPullRequest, userId?: string): boolean {
  const feedback = pr.currentUserFeedback
  return Boolean(userId && !pr.isDraft && pr.author?.id?.toLowerCase() !== userId.toLowerCase()
    && feedback?.mentionedAt && !feedback.waitingForMoreUpdates)
}

const daysSince = (at: string | undefined, now: number) => {
  const time = at ? Date.parse(at) : NaN
  return Number.isFinite(time) ? (now - time) / DAY_MS : NaN
}

/**
 * A PR the user reviews, and isn't waiting on, where guidance could unblock the author: a required check other than
 * comments or work item linking has failed for NEEDS_INPUT_AFTER_DAYS, or that long after publishing nobody has voted and
 * the user has no open feedback on it.
 */
export function couldUseCurrentUserInput(pr: TeamPullRequest, userId?: string, now = Date.now()): boolean {
  const feedback = pr.currentUserFeedback
  if (!isAwaitingCurrentUserReview(pr, userId) || feedback?.waitingForMoreUpdates) return false
  const stuck = pr.summary.checks?.checks.some((check) => !check.optional && check.state === 'failing'
    && !AUTHOR_PROCESS_POLICY_TYPES.has(check.policyType ?? '') && daysSince(check.completedAt, now) >= NEEDS_INPUT_AFTER_DAYS) ?? false
  const unreviewed = pr.reviewers.every((reviewer) => reviewer.vote === 0) && !feedback?.state && !feedback?.openThreadCount
    && daysSince(feedback?.publishedAt ?? pr.createdAt, now) >= NEEDS_INPUT_AFTER_DAYS
  return stuck || unreviewed
}

export function getPullRequestsForView(
  items: readonly TeamPullRequest[],
  view: PullRequestView,
  currentUserId?: string,
): TeamPullRequest[] {
  if (view === 'ready-for-me') return items.filter((pr) => isAwaitingCurrentUserReview(pr, currentUserId))
  if (view === 'my-pull-requests') {
    const userId = currentUserId?.toLowerCase()
    return userId ? items.filter((pr) => pr.author?.id?.toLowerCase() === userId) : []
  }
  // Drafts are the author's work in progress, so only My PRs shows them.
  return items.filter((pr) => !pr.isDraft && !pr.outsideReviewQueue)
}

export function hasAttentionFacet(
  pr: TeamPullRequest,
  facet: PullRequestAttentionFacet,
  { currentUserId, now = Date.now() }: { currentUserId?: string; now?: number } = {},
): boolean {
  if (facet === 'validation') {
    const checks = pr.summary.checks
    return checks?.checks.some((check) => !check.optional && (check.state === 'failing' || check.expired)) ?? false
  }
  // Publishing a draft adds its required reviewers.
  if (facet === 'no-reviewers') return !pr.isDraft && pr.reviewers.length === 0
  if (facet === 'first-review') return isWaitingForFirstReview(pr)
  if (facet === 'ready-for-you') return isReadyForCurrentUser(pr, currentUserId)
  if (facet === 'mentioned') return isMentioningCurrentUser(pr, currentUserId)
  if (facet === 'needs-input') return couldUseCurrentUserInput(pr, currentUserId, now)
  const createdAt = pr.createdAt ? Date.parse(pr.createdAt) : NaN
  return Number.isFinite(createdAt) && now - createdAt >= STALE_AFTER_DAYS * DAY_MS
}

export function countSharedFailingChecks(items: readonly TeamPullRequest[]): Array<{ name: string; pullRequestCount: number }> {
  const counts = new Map<string, { name: string; ids: Set<number> }>()
  for (const pr of items) {
    for (const check of pr.summary.checks?.checks ?? []) {
      if (check.optional || check.state !== 'failing') continue
      if (check.policyType && AUTHOR_PROCESS_POLICY_TYPES.has(check.policyType)) continue
      const key = check.name.trim().toLowerCase()
      if (!key) continue
      const entry = counts.get(key) ?? { name: check.name, ids: new Set<number>() }
      entry.ids.add(pr.id)
      counts.set(key, entry)
    }
  }
  return [...counts.values()]
    .filter((entry) => entry.ids.size > 1)
    .map(({ name, ids }) => ({ name, pullRequestCount: ids.size }))
    .sort((left, right) => right.pullRequestCount - left.pullRequestCount || left.name.localeCompare(right.name))
}

export function getPullRequestAgeDays(createdAt: string | undefined, now = Date.now()): number | undefined {
  if (!createdAt) return undefined
  const timestamp = Date.parse(createdAt)
  return Number.isFinite(timestamp) ? Math.max(0, Math.floor((now - timestamp) / DAY_MS)) : undefined
}

export function summarizePullRequestQueue(items: readonly TeamPullRequest[], now = Date.now()) {
  const authors = new Set<string>()
  const repositories = new Set<string>()
  const ages = { under3: 0, from3To6: 0, from7: 0, unknown: 0 }
  let unknownAuthors = 0
  let unavailableChecks = 0
  let oldestDays: number | undefined
  for (const pr of items) {
    const author = pr.author?.id || pr.author?.uniqueName
    if (author) authors.add(author.toLowerCase())
    else unknownAuthors++
    repositories.add((pr.repositoryId || pr.repositoryName).toLowerCase())
    const days = getPullRequestAgeDays(pr.createdAt, now)
    if (days === undefined) ages.unknown++
    else {
      ages[days < 3 ? 'under3' : days < 7 ? 'from3To6' : 'from7']++
      oldestDays = Math.max(oldestDays ?? 0, days)
    }
    if (!pr.summary.checks || pr.summary.checks.state === 'unavailable') unavailableChecks++
  }
  return { authorCount: authors.size, repositoryCount: repositories.size, unknownAuthors, ages, oldestDays, unavailableChecks }
}
