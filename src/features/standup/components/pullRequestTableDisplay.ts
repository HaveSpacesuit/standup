import svgChat from '@stratakit/icons/chat.svg'
import svgGitMerge from '@stratakit/icons/git-merge.svg'
import svgHourglass from '@stratakit/icons/hourglass.svg'
import svgInspection from '@stratakit/icons/inspection.svg'
import svgRetry from '@stratakit/icons/retry.svg'
import svgStatusDraft from '@stratakit/icons/status-draft.svg'
import svgUserAdd from '@stratakit/icons/user-add.svg'
import { isPullRequestReviewSatisfied } from '../../../ado/pullRequestReview'
import type { PullRequestActivity, PullRequestActivityKind } from '../../../ado/pullRequestActivity'
import type { TeamPullRequest } from '../../../ado/teamPullRequestInboxApi'
import type { PullRequestCheckDetail } from '../../../ado/types'
import { COMMENT_REQUIREMENTS_POLICY_TYPE, isAwaitingCurrentUserReview, isMentioningCurrentUser, isReadyForCurrentUser } from '../utils/teamPullRequestViews'
import { getChecksPresentation } from './pullRequestChecksPresentation'
import {
  formatShortAge,
  getPullRequestNextStep,
  getPullRequestProgress,
  type CardTone,
  type NextStep,
  type PullRequestProgress,
} from './developmentCardDisplay'

export type QueueableCheck = {
  name: string
  evaluationId: string
  /** An expired pass is queued again; a failed check is run again. Taken as expired when missing. */
  kind?: 'expired' | 'failed'
}

export type PullRequestChecksLine = {
  text: string
  tone: CardTone
  /** Every check with its state, for the line's tooltip. */
  details: string[]
}

/** The step text of a pull request that has no reviewers yet. */
export const ADD_REVIEWERS_STEP = 'Add reviewers'

export type PullRequestTableStep = Pick<NextStep, 'tone' | 'iconHref' | 'text' | 'tooltip'> & {
  /** Who acts next, with any short context, shown under the step. */
  detail?: string
  /** Expired required build validations that can be queued again from the dashboard. */
  queueChecks: QueueableCheck[]
  /** The current user's own PR meets every requirement and merges cleanly, so it can be completed from the dashboard. */
  canComplete?: boolean
  /**
   * `offer`: the user is reviewing someone else's PR and can choose to wait for more updates on it.
   * `waiting`: they chose to, and can stop waiting.
   */
  reviewWait?: 'offer' | 'waiting'
}

export type PullRequestActivityLine = {
  text: string
  /** Who acted and exactly when, for the tooltip and screen readers. */
  detail?: string
  at?: string
  /** No activity to report, or it could not be loaded. */
  muted: boolean
}

const ACTIVITY_LABELS: Record<PullRequestActivityKind, string> = {
  pushed: 'Pushed',
  approved: 'Approved',
  waiting: 'Reviewed',
  rejected: 'Rejected',
  commented: 'Commented',
  published: 'Published',
}

const ACTIVITY_MOMENT_FORMATTER = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

function describeActivity(activity: PullRequestActivity): string {
  const action = activity.kind === 'approved'
    ? activity.vote === 5 ? 'approved with suggestions' : 'approved'
    : activity.kind === 'waiting'
      ? 'voted Waiting for author'
      : activity.kind === 'published' ? 'published the draft' : activity.kind
  const what = activity.actorName ? `${activity.actorName} ${action}` : action.charAt(0).toUpperCase() + action.slice(1)
  return `${what} · ${ACTIVITY_MOMENT_FORMATTER.format(Date.parse(activity.at))}`
}

/** "just now", "25m ago", then the compact age the Open for column uses: "2h ago", "3d ago", "2w ago", "3mo ago". */
export function formatActivityAgo(at: string, now = Date.now()): string {
  const minutes = Math.floor(Math.max(now - Date.parse(at), 0) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  return `${formatShortAge(at, now)} ago`
}

/** The PR's newest push, vote, comment, or publish, as the design's "Pushed 2h ago" line under its age. */
export function getPullRequestActivityLine(
  pr: Pick<TeamPullRequest, 'latestActivity' | 'activityUnavailable'>,
  now = Date.now(),
): PullRequestActivityLine {
  const activity = pr.latestActivity
  if (activity) {
    return {
      text: `${ACTIVITY_LABELS[activity.kind]} ${formatActivityAgo(activity.at, now)}`,
      detail: describeActivity(activity),
      at: activity.at,
      muted: false,
    }
  }
  return { text: pr.activityUnavailable ? 'Activity unavailable' : 'No activity yet', muted: true }
}

function groupRequiredChecks(pr: Pick<TeamPullRequest, 'summary'>) {
  const checks = pr.summary.checks
  const required = checks?.checks.filter((check) => !check.optional) ?? []
  return {
    unavailable: !checks || checks.state === 'unavailable',
    applicable: required.filter((check) => check.state !== 'skipped'),
    failing: required.filter((check) => check.state === 'failing'),
    // An expired pass is reported as passing; it still has to run again before the PR can complete.
    expired: required.filter((check) => check.expired && (check.state === 'passing' || check.state === 'pending')),
    pending: required.filter((check) => check.state === 'pending' && !check.expired),
  }
}

function countChecks(count: number): string {
  return `${count} check${count === 1 ? '' : 's'}`
}

function joinNames(checks: readonly PullRequestCheckDetail[]): string {
  return checks.map((check) => check.name).join(', ')
}

function describeCheck(check: PullRequestCheckDetail): string {
  const state = check.expired && (check.state === 'passing' || check.state === 'pending')
    ? 'Expired'
    : check.state === 'failing'
      ? 'Failing'
      : check.state === 'pending'
        ? 'Pending'
        : check.state === 'skipped'
          ? 'Not applicable'
          : 'Passing'
  return `${check.name}: ${check.optional ? `${state} (optional)` : state}`
}

/**
 * The Development card's checks → review → complete strip, except that an expired required validation
 * or a draft keeps the PR from reading as ready to complete.
 */
export function getPullRequestGateProgress(pr: TeamPullRequest): PullRequestProgress {
  const progress = getPullRequestProgress(pr.summary)
  const { expired } = groupRequiredChecks(pr)
  if (!expired.length && !pr.isDraft) {
    return progress
  }

  const expiredLabel = `Required checks expired: ${joinNames(expired)}`
  const checks = !expired.length
    ? progress.checks
    : progress.checks.state === 'positive'
      ? {
          state: 'attention' as const,
          label: [expiredLabel, ...getChecksPresentation(pr.summary.checks).optionalItems.map((item) => item.text)].join(' · '),
        }
      : { state: progress.checks.state, label: `${progress.checks.label} · ${expiredLabel}` }
  const completion = pr.isDraft ? 'Draft, not ready to complete' : 'Not ready to complete'

  return {
    ...progress,
    checks,
    ready: false,
    label: `PR ${pr.id}. ${checks.label}. ${progress.review.label}. ${completion}.`,
  }
}

/** One short line for the required checks; the strip already carries the color. */
export function getPullRequestChecksLine(pr: TeamPullRequest): PullRequestChecksLine {
  const groups = groupRequiredChecks(pr)
  const details = (pr.summary.checks?.checks ?? []).map(describeCheck)
  if (groups.unavailable) {
    return { text: 'Checks unavailable', tone: 'attention', details: [getChecksPresentation(pr.summary.checks).text ?? 'Checks unavailable'] }
  }
  if (groups.failing.length) {
    return { text: `${countChecks(groups.failing.length)} failing`, tone: 'critical', details }
  }
  if (groups.expired.length) {
    return { text: `${countChecks(groups.expired.length)} expired`, tone: 'attention', details }
  }
  if (groups.pending.length) {
    return { text: `${countChecks(groups.pending.length)} pending`, tone: 'neutral', details }
  }
  return { text: groups.applicable.length ? 'Checks passing' : 'No required checks', tone: 'neutral', details }
}

/**
 * The current user's review turn: waiting for more updates, which they chose whatever the checks say, or, when review
 * feedback is all that's left, waiting on the author to answer their feedback or updated since it. These come before
 * the author-facing feedback and comment steps.
 */
function getCurrentUserReviewStep(
  pr: TeamPullRequest,
  currentUserId: string | undefined,
  groups: ReturnType<typeof groupRequiredChecks>,
  queueChecks: QueueableCheck[],
): PullRequestTableStep | undefined {
  const feedback = pr.currentUserFeedback
  if (!currentUserId || !feedback || !isAwaitingCurrentUserReview(pr, currentUserId)) return undefined
  if (feedback.waitingForMoreUpdates) {
    return {
      tone: 'neutral',
      iconHref: svgHourglass,
      text: 'Waiting on author',
      tooltip: 'You chose to wait for more updates. The wait ends at the next push, a comment from the author, or a reply in '
        + 'your threads, or once required checks pass if they were failing when you chose to wait.',
      detail: 'You\'re waiting for more updates',
      queueChecks,
      reviewWait: 'waiting',
    }
  }
  if (feedback.state === 'updated') {
    return isReadyForCurrentUser(pr, currentUserId) ? {
      tone: 'neutral',
      iconHref: svgInspection,
      text: 'Updated since your review',
      tooltip: 'Since your latest comment or vote, someone pushed, the author commented, or someone replied in your threads.',
      detail: 'You · review again',
      queueChecks,
    } : undefined
  }
  if (feedback.state !== 'awaiting-author') return undefined
  if (groups.unavailable || groups.pending.length || groups.failing.some((check) => check.policyType !== COMMENT_REQUIREMENTS_POLICY_TYPE)) {
    return undefined
  }
  const user = currentUserId.toLowerCase()
  const vote = pr.reviewers.find((reviewer) => !reviewer.isContainer && reviewer.id.toLowerCase() === user)?.vote ?? 0
  const voted = vote === -10 ? 'You rejected' : vote < 0 ? 'You voted Wait for author' : undefined
  const threads = feedback.openThreadCount ? `${feedback.openThreadCount} open thread${feedback.openThreadCount === 1 ? '' : 's'}` : undefined
  return {
    tone: 'neutral',
    iconHref: svgHourglass,
    text: 'Waiting on author',
    tooltip: 'Ready for your review again after a push, a comment from the author, or a reply in your threads.',
    detail: voted && threads ? `${voted} · ${threads}` : voted ?? `Your ${threads}`,
    queueChecks,
  }
}

/**
 * The Development card's next step, plus what only this page knows: expired validations, drafts, missing reviewers,
 * whether the current user is the author or an outstanding reviewer, and whether they can wait for more updates.
 */
export function getPullRequestTableStep(pr: TeamPullRequest, currentUserId?: string): PullRequestTableStep {
  const step = resolveTableStep(pr, currentUserId)
  return !step.reviewWait && canWaitForMoreUpdates(pr, currentUserId) ? { ...step, reviewWait: 'offer' } : step
}

// The user is reviewing someone else's PR and has caught up on it: they aren't already waiting on the author.
function canWaitForMoreUpdates(pr: TeamPullRequest, currentUserId: string | undefined): boolean {
  const feedback = pr.currentUserFeedback
  return feedback?.updatedAt !== undefined && feedback.state !== 'awaiting-author' && isAwaitingCurrentUserReview(pr, currentUserId)
}

function resolveTableStep(pr: TeamPullRequest, currentUserId?: string): PullRequestTableStep {
  const groups = groupRequiredChecks(pr)
  const queueChecks = groups.expired.flatMap((check) =>
    check.evaluationId && check.buildId !== undefined ? [{ name: check.name, evaluationId: check.evaluationId }] : [],
  )
  const owner = currentUserId && pr.author?.id?.toLowerCase() === currentUserId.toLowerCase() ? 'You' : 'Author'
  const base: NextStep = getPullRequestNextStep(pr.summary) ?? { tone: 'neutral', iconHref: svgGitMerge, text: 'Closed' }
  const fromBase = (detail: string, text = base.text): PullRequestTableStep => ({
    tone: base.tone,
    iconHref: base.iconHref,
    text,
    tooltip: base.tooltip,
    detail,
    queueChecks,
  })

  const reviewStep = getCurrentUserReviewStep(pr, currentUserId, groups, queueChecks)
  // An @mention asks for the user by name, so it comes before whatever else the PR waits on.
  if (isMentioningCurrentUser(pr, currentUserId)) {
    return {
      tone: 'neutral',
      iconHref: svgChat,
      text: 'Mentioned you',
      tooltip: 'Someone mentioned you in an open thread after your latest comment, vote, or push.',
      detail: 'You · reply in Azure DevOps',
      queueChecks,
    }
  }
  if (reviewStep) return reviewStep
  if (groups.failing.length || pr.summary.reviewState) {
    return fromBase(owner, groups.failing.length > 1 ? `Fix ${groups.failing.length} failing checks` : base.text)
  }
  if (groups.unavailable) {
    return fromBase('Verify in Azure DevOps')
  }
  // Drafts don't run builds automatically, and publishing evaluates policies, so expired or pending checks are expected.
  if (pr.isDraft) {
    return { tone: 'neutral', iconHref: svgStatusDraft, text: 'Publish draft', detail: owner, queueChecks }
  }
  if (groups.expired.length) {
    return {
      tone: 'attention',
      iconHref: svgRetry,
      text: groups.expired.length === 1 ? `Re-run expired check: ${groups.expired[0].name}` : `Re-run ${groups.expired.length} expired checks`,
      tooltip: groups.expired.length === 1 ? undefined : `Expired: ${joinNames(groups.expired)}`,
      detail: queueChecks.length ? undefined : `${owner} · queue in Azure DevOps`,
      queueChecks,
    }
  }
  if (groups.pending.length) {
    return fromBase('Pipeline', groups.pending.length > 1 ? `Waiting on ${groups.pending.length} checks` : base.text)
  }
  if (!pr.summary.reviewPolicy) {
    return fromBase('Verify in Azure DevOps')
  }
  if (!isPullRequestReviewSatisfied(pr.summary)) {
    if (!pr.reviewers.length) {
      return { tone: 'attention', iconHref: svgUserAdd, text: ADD_REVIEWERS_STEP, detail: owner, queueChecks }
    }
    return fromBase(isReadyForCurrentUser(pr, currentUserId) ? 'You · review requested' : 'Reviewers')
  }
  // Completing someone else's PR is left to its author; Azure DevOps' trial merge must have succeeded on the latest push.
  if (owner === 'You' && pr.mergeStatus === 'succeeded' && pr.lastMergeSourceCommitId) {
    return { ...fromBase(owner), canComplete: true }
  }
  return fromBase(`${owner} · complete in Azure DevOps`)
}
