import type { CurrentUser } from '../../../ado/currentUserApi'
import { toIdentityKeys } from '../../../ado/identity'
import type { TeamIterationOption, TeamMember, WorkItemPullRequestSummary, WorkItemSummary } from '../../../ado/types'
import { getOpenPullRequests, hasFailingRequiredCheck } from '../components/boardAttention'
import { getPullRequestProgress, isSamePerson, normalizeStateName } from '../components/developmentCardDisplay'
import { getCurrentSprintEffortTotals } from './sprintEffortTotals'
import { getPreviousSprintName } from './sprintLens'
import type { StatusColumn } from './statusColumnStyles'

/** Who "me" is, as the names a work item's AssignedTo can carry. */
export type AssignmentsViewer = {
  keys: ReadonlySet<string>
}

/** The signed-in user's names, widened with their team member entry, which may spell the name differently. */
export function resolveViewer(user: CurrentUser, members: readonly TeamMember[]): AssignmentsViewer {
  const member = members.find((candidate) => (Boolean(user.id) && candidate.id === user.id) || isSamePerson(candidate, user))
  return { keys: new Set([...toIdentityKeys(user), ...toIdentityKeys(member)]) }
}

export function isAssignedToViewer(item: WorkItemSummary, viewer: AssignmentsViewer): boolean {
  return toIdentityKeys(item.assignedTo).some((key) => viewer.keys.has(key))
}

/** Next move groups, in the order the page lists them. */
export const MOVE_GROUPS = ['move', 'progress', 'waiting', 'next', 'done'] as const
export type MoveGroup = (typeof MOVE_GROUPS)[number]

export const STATE_GROUPS = ['Blocked', 'Active', 'Review', 'New', 'Done'] as const satisfies readonly StatusColumn[]

export const ASSIGNMENT_GROUPINGS = ['move', 'state'] as const
export type AssignmentGrouping = (typeof ASSIGNMENT_GROUPINGS)[number]

export type AssignmentGroupKey = MoveGroup | StatusColumn

// Lower is more urgent. Anything above these waits on someone else, or on nothing at all.
const URGENCY_BROKEN = 0
const URGENCY_FEEDBACK = 1
const URGENCY_READY = 2
const URGENCY_UNPLANNED = 3

const QA_STATES: ReadonlySet<string> = new Set(['available for testing', 'ready to build'])

/** True when the item is in Review because QA has it, or is about to. */
export function isWaitingOnQa(item: WorkItemSummary): boolean {
  return item.status === 'Review' && QA_STATES.has(normalizeStateName(item.state))
}

export type AssignmentRow = {
  item: WorkItemSummary
  moveGroup: MoveGroup
  /** The pull requests the board lists for the item: active ones that are not drafts. */
  openPullRequests: WorkItemPullRequestSummary[]
  /** Linked pull requests the board does not list as open, which may be merged, abandoned or drafts. */
  otherPullRequestCount: number
  /** What the viewer has to do first, 0 being most urgent; null when nothing waits on them. */
  urgency: number | null
  /** The sprint the item was carried over from, when the current sprint inherited it. */
  carriedOverFrom: string | null
}

function getPullRequestUrgency(pullRequest: WorkItemPullRequestSummary): number | null {
  if (hasFailingRequiredCheck(pullRequest) || pullRequest.reviewState === 'rejected') {
    return URGENCY_BROKEN
  }

  if (pullRequest.reviewState === 'waiting-for-author') {
    return URGENCY_FEEDBACK
  }

  return getPullRequestProgress(pullRequest).ready ? URGENCY_READY : null
}

function getUrgency(item: WorkItemSummary, openPullRequests: readonly WorkItemPullRequestSummary[]): number | null {
  const urgencies = openPullRequests.map(getPullRequestUrgency)
  if (normalizeStateName(item.state) === 'failed testing') {
    urgencies.push(URGENCY_BROKEN)
  } else if (item.status === 'Review' && openPullRequests.length === 0 && !isWaitingOnQa(item)) {
    // In review with no open pull request: the next move is the developer's, such as handing the item to QA.
    urgencies.push(URGENCY_UNPLANNED)
  }

  const present = urgencies.filter((urgency): urgency is number => urgency !== null)
  return present.length > 0 ? Math.min(...present) : null
}

function getMoveGroup(item: WorkItemSummary, openPullRequests: readonly WorkItemPullRequestSummary[], urgency: number | null): MoveGroup {
  switch (item.status) {
    case 'Done':
      return 'done'
    case 'Blocked':
      return 'waiting'
    case 'New':
      return 'next'
    default:
      break
  }

  if (urgency !== null) {
    return 'move'
  }

  // Past the urgent cases, a Review item is with QA or has a pull request open with reviewers or the pipeline.
  if (item.status === 'Review') {
    return 'waiting'
  }

  return openPullRequests.length > 0 ? 'waiting' : 'progress'
}

export type AssignmentRowOptions = {
  currentIterationName: string | null
  teamIterations?: readonly TeamIterationOption[]
  rolledOverItemIds?: Readonly<Record<number, boolean>>
}

/** Whether the page lists the item: work items assigned to the viewer, with Done limited to the current sprint. */
export function isListedAssignment(item: WorkItemSummary, viewer: AssignmentsViewer, currentIterationName: string | null): boolean {
  if (item.kind === 'pull-request' || !isAssignedToViewer(item, viewer) || normalizeStateName(item.state) === 'removed') {
    return false
  }

  return item.status !== 'Done' || !currentIterationName || item.sprintName === currentIterationName
}

export function getAssignmentRows(
  items: readonly WorkItemSummary[],
  viewer: AssignmentsViewer,
  { currentIterationName, teamIterations, rolledOverItemIds }: AssignmentRowOptions,
): AssignmentRow[] {
  const previousSprintName = getPreviousSprintName(teamIterations, currentIterationName)

  return items
    .filter((item) => isListedAssignment(item, viewer, currentIterationName))
    .map((item) => {
      const openPullRequests = getOpenPullRequests(item)
      const urgency = getUrgency(item, openPullRequests)
      return {
        item,
        moveGroup: getMoveGroup(item, openPullRequests, urgency),
        openPullRequests,
        otherPullRequestCount: Math.max((item.linkedPullRequestIds?.length ?? 0) - openPullRequests.length, 0),
        urgency,
        carriedOverFrom: rolledOverItemIds?.[item.id] ? previousSprintName : null,
      }
    })
}

export type AssignmentGroup = {
  key: AssignmentGroupKey
  rows: AssignmentRow[]
  /** Summed effort of the rows; items without an estimate count as zero. */
  effort: number
}

function compareRows(left: AssignmentRow, right: AssignmentRow): number {
  const byUrgency = (left.urgency ?? Number.MAX_SAFE_INTEGER) - (right.urgency ?? Number.MAX_SAFE_INTEGER)
  return byUrgency !== 0 ? byUrgency : left.item.id - right.item.id
}

function compareDoneRows(left: AssignmentRow, right: AssignmentRow): number {
  const leftAt = Date.parse(left.item.recentActivityAt ?? '') || 0
  const rightAt = Date.parse(right.item.recentActivityAt ?? '') || 0
  return rightAt !== leftAt ? rightAt - leftAt : left.item.id - right.item.id
}

export function sumEffort(items: readonly WorkItemSummary[]): number {
  return items.reduce((total, item) => total + (typeof item.effort === 'number' ? item.effort : 0), 0)
}

/** Every group of the grouping, in page order and including empty ones. Urgent rows come first, and Done is newest first. */
export function groupAssignments(rows: readonly AssignmentRow[], grouping: AssignmentGrouping): AssignmentGroup[] {
  const keys: readonly AssignmentGroupKey[] = grouping === 'move' ? MOVE_GROUPS : STATE_GROUPS
  const byKey = new Map<AssignmentGroupKey, AssignmentRow[]>(keys.map((key) => [key, []]))
  for (const row of rows) {
    byKey.get(grouping === 'move' ? row.moveGroup : row.item.status)?.push(row)
  }

  return keys.map((key) => {
    const groupRows = (byKey.get(key) ?? []).sort(key === 'done' || key === 'Done' ? compareDoneRows : compareRows)
    return { key, rows: groupRows, effort: sumEffort(groupRows.map((row) => row.item)) }
  })
}

/** Whether the row matches the quick filter, which looks at the id, title, state and tags. */
export function matchesAssignmentFilter(item: WorkItemSummary, filter: string): boolean {
  const terms = filter.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (terms.length === 0) {
    return true
  }

  const haystack = [String(item.id), item.title, item.state ?? '', ...(item.tags ?? [])].join(' ').toLowerCase()
  return terms.every((term) => haystack.includes(term))
}

export type SprintEffortSegments = {
  done: number
  review: number
  open: number
  total: number
}

/** The viewer's current-sprint effort: finished, in review, and everything still open. */
export function getSprintEffortSegments(items: readonly WorkItemSummary[], currentIterationName: string | null): SprintEffortSegments {
  const totals = getCurrentSprintEffortTotals(items, currentIterationName)
  const open = totals.Blocked + totals.New + totals.Active
  return { done: totals.Done, review: totals.Review, open, total: totals.Done + totals.Review + open }
}
