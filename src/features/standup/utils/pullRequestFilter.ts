import type { TeamPullRequest } from '../../../ado/teamPullRequestInboxApi'
import { getPullRequestChecksLine, getPullRequestTableStep } from '../components/pullRequestTableDisplay'
import { formatAssignee } from './backlogValue'
import { normalizeQuickFilterText } from './boardFilters'

/** Shown in muted text in place of an author. */
export const UNKNOWN_AUTHOR_LABEL = 'Unknown author'

/**
 * The text each PR row shows, like Backlog's and Triage's visible text: the title, "PR 42", the repository, the target
 * branch, the Draft and Work items unavailable markers, and each linked work item's type (its icon's name), ID, and title; the author; the
 * required-check line and each check in its tooltip; and the next step with who acts next. The quick filter searches
 * exactly these strings. Open for is left out, as Age is on Backlog: the age and latest activity change on their own,
 * so a filter on them would stop matching. So is the approval count, which is only numbers.
 */
export function getPullRequestVisibleText(pr: TeamPullRequest, currentUserId?: string): string[] {
  const checks = getPullRequestChecksLine(pr)
  const step = getPullRequestTableStep(pr, currentUserId)
  return [
    pr.title,
    `PR ${pr.id}`,
    pr.repositoryName,
    pr.targetBranch ?? '',
    ...(pr.isDraft ? ['Draft'] : []),
    ...(pr.workItemsUnavailable ? ['Work items unavailable'] : []),
    ...pr.linkedWorkItems.flatMap((item) => [item.workItemType ?? 'Work item', String(item.id), item.title ?? '']),
    formatAssignee(pr.author) || UNKNOWN_AUTHOR_LABEL,
    checks.text,
    ...checks.details,
    step.text,
    step.tooltip ?? '',
    step.detail ?? '',
  ]
}

/** Keeps the PRs whose visible text contains the quick filter text; returns `items` itself when none are excluded. */
export function filterPullRequests(items: TeamPullRequest[], input: string, currentUserId?: string): TeamPullRequest[] {
  const query = normalizeQuickFilterText(input)
  if (!query) return items
  const kept = items.filter((pr) => getPullRequestVisibleText(pr, currentUserId).some((text) => text.toLowerCase().includes(query)))
  return kept.length === items.length ? items : kept
}

/** "1 PR", "8 PRs", or "3 of 8 PRs" while the quick filter hides some, like Backlog's bug count. */
export function formatPullRequestCount(shownCount: number, totalCount: number): string {
  const noun = totalCount === 1 ? 'PR' : 'PRs'
  return shownCount === totalCount ? `${totalCount} ${noun}` : `${shownCount} of ${totalCount} ${noun}`
}
