import type { PipelineRun } from '../../../ado/pipelineRunsApi'
import type { TeamPullRequest } from '../../../ado/queryEngine'
import type { TriageItem, WorkItemPullRequestSummary, WorkItemSummary } from '../../../ado/types'
import { getAssignmentCardStep } from '../components/myAssignmentsDisplay'
import { ADD_REVIEWERS_STEP, getPullRequestTableStep, type PullRequestTableStep, type QueueableCheck } from '../components/pullRequestTableDisplay'
import { getAssignmentPullRequests, getPullRequestKey, getSoleBlockerChecks, type AssignmentPullRequest } from './assignmentPullRequests'
import { isInboxItemHidden, type InboxHidden, type InboxSourceId, type InboxTestAlertSelection, type InboxTestAlertStatus } from './inboxPreferences'
import { URGENCY_BROKEN, URGENCY_FEEDBACK, URGENCY_READY, URGENCY_UNPLANNED, type AssignmentRow } from './myAssignments'
import { AT_RISK_PROJECTED_SHARE, type ReadySprintForecast, type SprintForecast } from './sprintForecast'
import type { FinishIdea, PlacementIdea, StalledIdea } from './sprintRecovery'
import type { SprintRecovery } from './sprintRecoveryInput'
import { isSnoozed, type SnoozeMap } from './sprintRecoverySnooze'
import { isMentioningCurrentUser, isReadyForCurrentUser } from './teamPullRequestViews'
import { formatPassRate, formatTestCount, formatTestUsualRange, pluralizeTests, TEST_HEALTH_STATUS_LABELS, testPipelineShortName, type TestPipelineHealth, type TestTimeAxis } from './testHealth'
import { testStageLabel, type TestPipeline } from './testPipelines'
import { countTriageGroup, formatTriageVisit, getTriageEntry, groupTriageInbox, type TriageInboxGroupKey } from './triageInbox'
import { isTriageCleared } from './triageRules'

/** One thing in a section, with what the Inbox needs to put it away or find it again. */
export type InboxEntry<Value> = {
  /** Identifies the item across visits, so a dismissal or snooze finds it again. */
  key: string
  /** What the item says now; a dismissed item comes back when this changes. */
  signature: string
  /** The text the quick filter looks in. */
  searchText: string
  value: Value
}

export function inboxEntryKey(source: InboxSourceId, id: string | number): string {
  return `${source}:${id}`
}

/** True when every word of the filter is somewhere in the text. */
export function matchesInboxFilter(searchText: string, filter: string): boolean {
  const terms = filter.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const haystack = searchText.toLowerCase()
  return terms.every((term) => haystack.includes(term))
}

/** The entries left after the quick filter and the items put away, and the keys of the ones that were put away. */
export function filterInboxEntries<Value>(
  entries: readonly InboxEntry<Value>[],
  { hidden, filter, now }: { hidden: InboxHidden; filter: string; now: number },
): { visible: InboxEntry<Value>[]; hiddenKeys: string[] } {
  const hiddenKeys: string[] = []
  const visible: InboxEntry<Value>[] = []
  for (const entry of entries) {
    if (isInboxItemHidden(hidden, entry.key, entry.signature, now)) {
      hiddenKeys.push(entry.key)
    } else if (matchesInboxFilter(entry.searchText, filter)) {
      visible.push(entry)
    }
  }
  return { visible, hiddenKeys }
}

/**
 * The pull requests a work item's row lists: the board's open ones, read from the inbox's fresher copy, without drafts,
 * which the Inbox leaves out.
 */
export function getRowPullRequests(
  openPullRequests: readonly WorkItemPullRequestSummary[],
  inboxPullRequests: readonly TeamPullRequest[] | undefined,
): AssignmentPullRequest[] {
  return getAssignmentPullRequests(openPullRequests, inboxPullRequests).filter(({ inbox }) => !inbox?.isDraft)
}

type Ranked<Value> = { entry: InboxEntry<Value>; urgency: number }

/**
 * Items on the Development board whose next move is the viewer's, most urgent first. An item in review that has only a
 * draft pull request is left out: publishing the draft is the move, and the Inbox does not list drafts.
 */
function getWorkItemEntries(rows: readonly AssignmentRow[], currentIterationName: string | null): Ranked<AssignmentRow>[] {
  return rows
    .filter((row) => row.moveGroup === 'move' && !(row.urgency === URGENCY_UNPLANNED && (row.draftPullRequestCount ?? 0) > 0))
    .sort((left, right) => (left.urgency ?? Infinity) - (right.urgency ?? Infinity)
      || Date.parse(right.item.recentActivityAt ?? '') - Date.parse(left.item.recentActivityAt ?? '') || left.item.id - right.item.id)
    .map((row) => {
      const step = getAssignmentCardStep(row, currentIterationName)
      const pullRequestSteps = row.openPullRequests.map((pullRequest) => `${pullRequest.id}:${pullRequest.reviewState ?? ''}:${pullRequest.checks?.state ?? ''}`)
      return {
        urgency: row.urgency ?? URGENCY_UNPLANNED,
        entry: {
          key: inboxEntryKey('my-prs', row.item.id),
          // Only what the board holds, so reading the pull request inbox later doesn't bring back an item put away.
          signature: [row.item.state, row.urgency, ...pullRequestSteps].join('|'),
          searchText: [row.item.id, row.item.title, row.item.state, ...(row.item.tags ?? []), step?.text].join(' '),
          value: row,
        },
      }
    })
}

export type InboxPullRequest = {
  pr: TeamPullRequest
  step: PullRequestTableStep
  /** The required validations that alone stand between the pull request and completing it. */
  soleBlocker: QueueableCheck[]
}

/** Whether a pull request has a quick action to offer: publish a draft, queue the validations that alone block it, or complete it. */
export function hasPullRequestQuickAction(pr: TeamPullRequest, queueChecks: readonly QueueableCheck[], completable: boolean): boolean {
  return pr.isDraft || queueChecks.length > 0 || completable
}

function toPullRequestEntry(source: InboxSourceId, pr: TeamPullRequest, currentUserId: string | undefined): InboxEntry<InboxPullRequest> {
  const step = getPullRequestTableStep(pr, currentUserId)
  return {
    key: inboxEntryKey(source, getPullRequestKey(pr)),
    // A new push, a new vote from the user, or a new mention changes what is waiting on them, so the item comes back.
    signature: [
      step.text, step.detail, pr.lastMergeSourceCommitId, pr.currentUserFeedback?.updatedAt, pr.currentUserFeedback?.state,
      // Only when present, so signatures saved before mentions were read still match.
      ...(pr.currentUserFeedback?.mentionedAt ? [pr.currentUserFeedback.mentionedAt] : []),
    ].join('|'),
    searchText: [pr.id, pr.title, pr.repositoryName, pr.targetBranch, step.text, ...pr.linkedWorkItems.map((item) => `${item.id} ${item.title ?? ''}`)].join(' '),
    value: { pr, step, soleBlocker: getSoleBlockerChecks(pr) },
  }
}

/**
 * How soon the author has to look at a pull request, on the same scale as a work item's urgency: a failing check or a
 * rejection, then feedback to answer, then one that is ready to complete or only waits on a validation to run again,
 * then one with no reviewers. Null for a draft, and for one that only waits on reviewers or a build, or whose only news
 * is an expired validation.
 */
function getAuthorUrgency({ pr, step, soleBlocker }: InboxPullRequest): number | null {
  if (pr.isDraft) return null
  if (step.tone === 'critical') return URGENCY_BROKEN
  if (pr.summary.reviewState === 'waiting-for-author') return URGENCY_FEEDBACK
  if (step.canComplete || soleBlocker.length > 0) return URGENCY_READY
  return step.text === ADD_REVIEWERS_STEP ? URGENCY_UNPLANNED : null
}

function getOwnPullRequestEntries(items: readonly TeamPullRequest[], currentUserId: string | undefined): Ranked<InboxPullRequest>[] {
  const user = currentUserId?.toLowerCase()
  if (!user) return []
  return items
    .filter((pr) => pr.author?.id?.toLowerCase() === user)
    .map((pr) => toPullRequestEntry('my-prs', pr, currentUserId))
    .flatMap((entry) => {
      const urgency = getAuthorUrgency(entry.value)
      return urgency === null ? [] : [{ entry, urgency }]
    })
    .sort((left, right) => left.urgency - right.urgency || Date.parse(left.entry.value.pr.createdAt ?? '') - Date.parse(right.entry.value.pr.createdAt ?? ''))
}

/** What "My pull requests" lists: a work item with a next move for the viewer, or one of their own pull requests. */
export type InboxMyEntry = AssignmentRow | InboxPullRequest

export const isPullRequestEntry = (entry: InboxEntry<InboxMyEntry>): entry is InboxEntry<InboxPullRequest> => 'pr' in entry.value
export const isWorkItemEntry = (entry: InboxEntry<InboxMyEntry>): entry is InboxEntry<AssignmentRow> => 'item' in entry.value

/**
 * Where the viewer has the next move: Development items whose pull request is failing, has feedback or is ready, or that
 * are in review without one, each listing its own pull requests; and the viewer's other pull requests that need them,
 * such as one with no linked item or whose only blocker is an expired validation. Most urgent first, items before pull
 * requests of equal urgency. A pull request an item already lists is not listed again.
 */
export function getMyPullRequestEntries({ rows, pullRequests, inboxPullRequests, currentUserId, currentIterationName }: {
  rows: readonly AssignmentRow[]
  pullRequests: readonly TeamPullRequest[]
  /** The inbox's pull requests by the work items they link to. */
  inboxPullRequests: ReadonlyMap<number, readonly TeamPullRequest[]>
  currentUserId: string | undefined
  currentIterationName: string | null
}): InboxEntry<InboxMyEntry>[] {
  const items = getWorkItemEntries(rows, currentIterationName)
  const listed = new Set(items.flatMap(({ entry: { value } }) =>
    getRowPullRequests(value.openPullRequests, inboxPullRequests.get(value.item.id)).map(({ summary }) => getPullRequestKey(summary))))
  const own = getOwnPullRequestEntries(pullRequests, currentUserId).filter(({ entry }) => !listed.has(getPullRequestKey(entry.value.pr)))
  const ranked: Ranked<InboxMyEntry>[] = [...items, ...own]
  return ranked.sort((left, right) => left.urgency - right.urgency).map(({ entry }) => entry)
}

/** Pull requests the viewer is a reviewer on that are worth opening now, or that mention them, the oldest first. */
export function getToReviewEntries(items: readonly TeamPullRequest[], currentUserId: string | undefined): InboxEntry<InboxPullRequest>[] {
  return items
    .filter((pr) => isReadyForCurrentUser(pr, currentUserId) || isMentioningCurrentUser(pr, currentUserId))
    .sort((left, right) => (Date.parse(left.createdAt ?? '') || Infinity) - (Date.parse(right.createdAt ?? '') || Infinity))
    .map((pr) => toPullRequestEntry('to-review', pr, currentUserId))
}

const DAY_MS = 86_400_000

/**
 * The items in the Triage page's "New since your last visit" group, the longest waiting first: those that reached the
 * queue since the viewer last opened Triage, which is nothing before a first visit, as on that page. Items waiting on
 * someone else are left out, and so are ones an edit has cleared, which the page lists until the queue reloads.
 */
export function getTriageEntries(items: readonly TriageItem[], waitingTags: readonly string[], lastVisit: number | null): InboxEntry<TriageItem>[] {
  const group = groupTriageInbox(items, waitingTags, lastVisit).find(({ key }) => key === 'new')
  return (group?.items ?? [])
    .filter((item) => !isTriageCleared(item))
    .map((item) => ({
      key: inboxEntryKey('triage', item.id),
      // An item that is tagged for triage again after being cleared is new again.
      signature: getTriageEntry(item)?.at ?? item.createdAt ?? '',
      searchText: [item.id, item.title, item.workItemType, item.state, ...item.tags].join(' '),
      value: item,
    }))
}

/**
 * What the triage queue still holds beyond the items `getTriageEntries` lists, counted as the Triage page groups them:
 * items already seen, and items waiting on others. Items an edit has cleared are left out.
 */
export function countTriageQueueRest(items: readonly TriageItem[], waitingTags: readonly string[], lastVisit: number | null): { todo: number; waiting: number } {
  const groups = groupTriageInbox(items, waitingTags, lastVisit)
  const count = (key: TriageInboxGroupKey) => {
    const group = groups.find((candidate) => candidate.key === key)
    return group ? countTriageGroup(group) : 0
  }
  return { todo: count('todo'), waiting: count('waiting') }
}

/** The triage all-clear line, saying what is left in the queue so that "nothing new" is not read as an empty queue. */
export function describeTriageAllClear(rest: { todo: number; waiting: number }): string | undefined {
  const parts = [
    rest.todo > 0 ? `${rest.todo} still to triage` : '',
    rest.waiting > 0 ? `${rest.waiting} waiting on others` : '',
  ].filter(Boolean)
  return parts.length ? `Nothing new in triage. ${parts.join(' and ')}.` : undefined
}

/** What "new" is measured from, worded as the Triage page words it, so the two can be read against each other. */
export function describeTriageBaseline(lastVisit: number | null, now: number): string {
  return lastVisit === null
    ? 'No earlier visit to Triage, so nothing counts as new yet.'
    : `New since ${formatTriageVisit(lastVisit, new Date(now))}`
}

export type InboxPipelineRun = { watch: TestPipeline; run: PipelineRun }

/** Watched pipelines whose latest run failed in the last day, the newest failure first. A later pass means it recovered. */
export function getFailedPipelineEntries(
  histories: readonly { watch: TestPipeline; runs: readonly PipelineRun[] }[] | undefined,
  now: number,
): InboxEntry<InboxPipelineRun>[] {
  return (histories ?? [])
    .flatMap(({ watch, runs }) => {
      const run = runs.at(-1)
      return run && run.outcome === 'failed' && now - run.finished <= DAY_MS ? [{ watch, run }] : []
    })
    .sort((left, right) => right.run.finished - left.run.finished)
    .map((value) => ({
      key: inboxEntryKey('pipelines', value.watch.id),
      signature: String(value.run.id),
      searchText: [value.watch.shortName, value.watch.name, value.run.name, 'failed'].join(' '),
      value,
    }))
}

/** What stands out about the latest run, in the order a reader wants it: the numbers that are off, then what is normal. */
export function getTestAlertDetails(health: TestPipelineHealth): string[] {
  const { latest, status } = health
  if (status === 'stale') return [`Last ran ${pluralizeTests(health.idleDays, 'working day')} ago`, `${formatPassRate(latest.rate)} passed`]
  const passed = `${formatPassRate(latest.rate)} passed`
  if (status === 'fewer') {
    const share = Math.round((1 - latest.total / health.medianTotal) * 100)
    return [`${formatTestCount(latest.total)} tests ran · usually about ${formatTestCount(health.usualTotal)} (−${share}%)`, passed]
  }
  return [`${passed} · usually ${formatTestUsualRange(health)}`, `${formatTestCount(latest.failed)} failed of ${formatTestCount(latest.total)}`]
}

export type InboxSprintIdea = { key: string; itemId: number; title: string; text: string }

/** A test pipeline with how its latest run compares to its usual results; `axis` is the time axis the health was measured on. */
export type InboxTestAlert = { pipeline: TestPipeline; health: TestPipelineHealth; axis: TestTimeAxis }

// A sharp drop outranks fewer tests, which outranks below usual; a pipeline that went quiet comes last.
const TEST_ALERT_RANK: Record<InboxTestAlertStatus, number> = { sharp: 0, fewer: 1, below: 2, stale: 3 }

/**
 * The test pipelines whose status is one the viewer chose to be alerted on, the most serious first. The status is the one
 * Tests shows, so the two pages agree. A dismissal returns when the pipeline has a newer run or another status.
 */
export function getTestAlertEntries(alerts: readonly InboxTestAlert[], alertOn: InboxTestAlertSelection): InboxEntry<InboxTestAlert>[] {
  return alerts
    .flatMap((alert) => {
      const { status } = alert.health
      return status !== 'usual' && alertOn[status] ? [{ alert, status }] : []
    })
    .sort((left, right) => TEST_ALERT_RANK[left.status] - TEST_ALERT_RANK[right.status])
    .map(({ alert, status }) => ({
      key: inboxEntryKey('tests', alert.pipeline.id),
      signature: `${status}:${alert.health.latest.runId}`,
      searchText: [testPipelineShortName(alert.pipeline), alert.pipeline.name, testStageLabel(alert.pipeline.stageName), TEST_HEALTH_STATUS_LABELS[status]].join(' '),
      value: alert,
    }))
}

export type InboxSprint = {
  name: string | null
  forecast: ReadySprintForecast
  /** The share of today's scope the forecast expects to be Done. */
  share: number
  /** Sprint recovery's ideas that have a work item to open and are not snoozed, the most useful first. */
  ideas: InboxSprintIdea[]
}

type SprintIdea = FinishIdea | StalledIdea | PlacementIdea

const workingDays = (count: number) => `${count} working ${count === 1 ? 'day' : 'days'}`

/** The sprint, when its forecast puts less than the at-risk share of scope at Done, with its recovery ideas not snoozed on Development. */
export function getSprintEntries(
  forecast: SprintForecast,
  recovery: SprintRecovery | null,
  sprintName: string | null,
  snoozes: SnoozeMap,
  today: Date,
  /** Two teams can share a sprint, so what is put away is kept per team. */
  teamId: string,
): InboxEntry<InboxSprint>[] {
  if (forecast.status !== 'ready' || forecast.projected.total <= 0) return []
  const share = forecast.projected.complete / forecast.projected.total
  if (share >= AT_RISK_PROJECTED_SHARE) return []

  const all: InboxSprintIdea[] = []
  if (recovery) {
    const { plan, cards } = recovery
    const memberName = (key: string) => plan.loads.get(key)?.member.name ?? 'a teammate'
    const ideas = plan.order.flatMap((lever): readonly SprintIdea[] => (
      lever === 'finish' ? plan.finish : lever === 'stalled' ? plan.stalled : lever === 'assign' ? plan.assign : lever === 'rebalance' ? plan.rebalance : []
    ))
    for (const idea of ideas) {
      if (isSnoozed(snoozes, idea.key, today)) continue
      const text = idea.lever === 'finish'
        ? idea.kind === 'complete' ? 'Its pull request is ready to complete' : idea.kind === 'review' ? 'Its pull request is waiting on a review' : 'Its pull request is failing'
        : idea.lever === 'stalled'
          ? idea.kind === 'blocked' ? `Blocked for ${workingDays(idea.idleWorkingDays)}` : `No change in ${workingDays(idea.idleWorkingDays)}`
          : idea.lever === 'assign' ? `Could go to ${memberName(idea.to)}` : `Could move to ${memberName(idea.to)}`
      all.push({ key: idea.key, itemId: idea.itemId, title: cards.get(idea.itemId)?.title ?? `Work item ${idea.itemId}`, text })
    }
  }
  return [{
    key: inboxEntryKey('sprint', `${teamId}:${sprintName ?? 'current'}`),
    // Back when the sprint slips into a lower tenth of its scope.
    signature: String(Math.floor(share * 10)),
    searchText: ['sprint at risk', sprintName, ...all.map((idea) => `${idea.itemId} ${idea.title} ${idea.text}`)].join(' '),
    value: { name: sprintName, forecast, share, ideas: all },
  }]
}

export type InboxQueryItem = {
  item: WorkItemSummary
  /** The pinned queries the item is new in. */
  queryNames: string[]
}

/** Work items that entered a pinned query since the viewer last saw it, the most recently changed first. */
export function getQueryEntries(items: readonly InboxQueryItem[], now: number): InboxEntry<InboxQueryItem>[] {
  // A dismissal lasts the day; the item is no longer new tomorrow, and is new again only if it enters a query again.
  const today = new Date(now).toDateString()
  const changedAt = ({ item }: InboxQueryItem) => Date.parse(item.recentActivityAt ?? item.createdAt ?? '') || 0
  return [...items]
    .sort((left, right) => changedAt(right) - changedAt(left) || right.item.id - left.item.id)
    .map((value) => ({
      key: inboxEntryKey('queries', value.item.id),
      signature: today,
      searchText: [value.item.id, value.item.title, value.item.workItemType, value.item.state, ...(value.item.tags ?? []), ...value.queryNames].join(' '),
      value,
    }))
}
