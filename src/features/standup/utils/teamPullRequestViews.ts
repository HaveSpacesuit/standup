import type { TeamPullRequest } from '../../../ado/teamPullRequestInboxApi'

export const PULL_REQUEST_VIEWS = ['team', 'my-pull-requests', 'ready-for-me'] as const
export type PullRequestView = (typeof PULL_REQUEST_VIEWS)[number]
export type PullRequestAttentionFacet = 'validation' | 'stale' | 'no-reviewers' | 'first-review'

const STALE_AFTER_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000
const COMMENT_REQUIREMENTS_POLICY_TYPE = 'comment requirements'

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

function hasCurrentUserReviewAssignment(pr: TeamPullRequest, userId: string): boolean {
  const user = userId.toLowerCase()
  return pr.reviewers.some((reviewer) => {
    if (reviewer.vote !== 0) return false
    if (reviewer.assignedToConfiguredTeam) return true
    return reviewer.isContainer
      ? reviewer.assignedToCurrentUserGroup === true
      : reviewer.id.toLowerCase() === user
  })
}

function currentUserHasAlreadyReviewed(pr: TeamPullRequest, userId: string): boolean {
  const user = userId.toLowerCase()
  return pr.reviewers.some((reviewer) =>
    !reviewer.isContainer && reviewer.id.toLowerCase() === user && reviewer.vote !== 0,
  )
}

export function isReadyForCurrentUser(pr: TeamPullRequest, userId?: string): boolean {
  if (!userId || !pr.author?.id || pr.isDraft || pr.author.id.toLowerCase() === userId.toLowerCase()) return false
  // Open comment threads are part of the review, often the reviewer's own, so they don't take a PR off To review.
  return areRequiredChecksPassing(pr, { ignoreComments: true })
    && hasCurrentUserReviewAssignment(pr, userId)
    && !currentUserHasAlreadyReviewed(pr, userId)
}

export function getPullRequestsForView(
  items: readonly TeamPullRequest[],
  view: PullRequestView,
  currentUserId?: string,
): TeamPullRequest[] {
  if (view === 'ready-for-me') return items.filter((pr) => isReadyForCurrentUser(pr, currentUserId))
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
  now = Date.now(),
): boolean {
  if (facet === 'validation') {
    const checks = pr.summary.checks
    return checks?.checks.some((check) => !check.optional && (check.state === 'failing' || check.expired)) ?? false
  }
  // Publishing a draft adds its required reviewers.
  if (facet === 'no-reviewers') return !pr.isDraft && pr.reviewers.length === 0
  if (facet === 'first-review') return isWaitingForFirstReview(pr)
  const createdAt = pr.createdAt ? Date.parse(pr.createdAt) : NaN
  return Number.isFinite(createdAt) && now - createdAt >= STALE_AFTER_DAYS * DAY_MS
}

// These policies fail on routine author follow-up (open comments, missing links), not environment or pipeline health.
const AUTHOR_PROCESS_POLICY_TYPES = new Set([COMMENT_REQUIREMENTS_POLICY_TYPE, 'work item linking'])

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
