import type { CurrentUser } from '../../../ado/currentUserApi'
import { toIdentityKeys } from '../../../ado/identity'
import type { ResolvedWorkItemAssignee, TeamIterationOption, TeamMember, WorkItemPullRequestSummary, WorkItemSummary } from '../../../ado/types'
import { getOpenPullRequests, hasFailingRequiredCheck } from '../components/boardAttention'
import { getPullRequestProgress, isSamePerson, normalizeStateName } from '../components/developmentCardDisplay'
import { getCurrentSprintEffortTotals } from './sprintEffortTotals'
import { getPreviousSprintName } from './sprintLens'
import type { StatusColumn } from './statusColumnStyles'

/** Who "me" is, as the names a work item's AssignedTo can carry. */
export type AssignmentsViewer = {
  keys: ReadonlySet<string>
  /** The viewer's team member name, which names their Development row; null when they are not on the team. */
  rowLabel: string | null
}

/** The signed-in user's names, widened with their team member entry, which may spell the name differently. */
export function resolveViewer(user: CurrentUser, members: readonly TeamMember[]): AssignmentsViewer {
  const member = members.find((candidate) => (Boolean(user.id) && candidate.id === user.id) || isSamePerson(candidate, user))
  return { keys: new Set([...toIdentityKeys(user), ...toIdentityKeys(member)]), rowLabel: member?.displayName ?? null }
}

export function isAssignedToViewer(item: WorkItemSummary, viewer: AssignmentsViewer): boolean {
  return toIdentityKeys(item.assignedTo).some((key) => viewer.keys.has(key))
}

/** Who the board's Development rows put each work item under: the team member who has it, or last had it. */
export type WorkItemAssignees = Readonly<Record<number, ResolvedWorkItemAssignee>>

/** Whether the Development board shows the item in the viewer's row, whoever has it now. A teammate's item is in theirs. */
export function isInViewerRow(item: WorkItemSummary, viewer: AssignmentsViewer, assignees: WorkItemAssignees): boolean {
  const resolved = assignees[item.id]
  return viewer.rowLabel !== null && resolved?.kind === 'team-member' && resolved.label.toLowerCase() === viewer.rowLabel.toLowerCase()
}

/** Next move groups, in the order the page lists them. */
export const MOVE_GROUPS = ['move', 'progress', 'waiting', 'next', 'handed', 'done'] as const
export type MoveGroup = (typeof MOVE_GROUPS)[number]

/** How far back finished items are listed: the current sprint, it and the one before, or not at all. */
export const DONE_WINDOWS = ['sprint', 'two', 'none'] as const
export type DoneWindow = (typeof DONE_WINDOWS)[number]
export const DEFAULT_DONE_WINDOW: DoneWindow = 'sprint'

export const STATE_GROUPS = ['Blocked', 'Active', 'Review', 'New', 'Done'] as const satisfies readonly StatusColumn[]

export const ASSIGNMENT_GROUPINGS = ['move', 'state'] as const
export type AssignmentGrouping = (typeof ASSIGNMENT_GROUPINGS)[number]

export type AssignmentGroupKey = MoveGroup | StatusColumn

/** Every group either view lists. The two views' keys never overlap, so one collapsed set can serve both. */
export const ASSIGNMENT_GROUP_KEYS: readonly AssignmentGroupKey[] = [...MOVE_GROUPS, ...STATE_GROUPS]

// Lower is more urgent. Anything above these waits on someone else, or on nothing at all.
export const URGENCY_BROKEN = 0
export const URGENCY_FEEDBACK = 1
export const URGENCY_READY = 2
export const URGENCY_UNPLANNED = 3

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
  /** True when the viewer developed the item and someone else, usually QA, has it now. */
  handedOff: boolean
  /** Unpublished draft pull requests of the item, which the board does not list. Set once the pull request inbox is read. */
  draftPullRequestCount?: number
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
  /** How far back finished items are listed; defaults to the current sprint. */
  doneWindow?: DoneWindow
  /** The Development row each item sits in, which is how items handed off to someone else are found. */
  workItemAssignees?: WorkItemAssignees
}

/**
 * The sprints, lower-cased, whose finished items are listed; null when the current sprint is unknown, so none is cut off.
 * Two sprints reaches back to the one before the current sprint.
 */
function getDoneSprints(doneWindow: DoneWindow, currentIterationName: string | null, teamIterations: readonly TeamIterationOption[] | undefined): ReadonlySet<string> | null {
  if (doneWindow === 'none') {
    return new Set()
  }

  const current = currentIterationName?.trim().toLowerCase()
  if (!current) {
    return null
  }

  const previous = doneWindow === 'two' ? getPreviousSprintName(teamIterations, currentIterationName)?.trim().toLowerCase() : undefined
  return new Set(previous ? [current, previous] : [current])
}

/**
 * True for an item the viewer developed that someone else has now: it sits in the viewer's Development row but is not
 * assigned to them. An item QA sent back, which is theirs to fix, and a finished item are not handed off.
 */
export function isHandedOff(item: WorkItemSummary, viewer: AssignmentsViewer, assignees: WorkItemAssignees): boolean {
  return item.status !== 'Done'
    && normalizeStateName(item.state) !== 'failed testing'
    && !isAssignedToViewer(item, viewer)
    && isInViewerRow(item, viewer, assignees)
}

function isListed(item: WorkItemSummary, viewer: AssignmentsViewer, assignees: WorkItemAssignees, doneSprints: ReadonlySet<string> | null): boolean {
  if (item.kind === 'pull-request' || normalizeStateName(item.state) === 'removed') {
    return false
  }

  if (!isAssignedToViewer(item, viewer) && !isInViewerRow(item, viewer, assignees)) {
    return false
  }

  return item.status !== 'Done' || doneSprints === null || doneSprints.has((item.sprintName ?? '').trim().toLowerCase())
}

/**
 * Whether the page lists the item: work items assigned to the viewer, or in their Development row after a hand-off,
 * with Done limited to the done window.
 */
export function isListedAssignment(item: WorkItemSummary, viewer: AssignmentsViewer, options: AssignmentRowOptions): boolean {
  const doneSprints = getDoneSprints(options.doneWindow ?? DEFAULT_DONE_WINDOW, options.currentIterationName, options.teamIterations)
  return isListed(item, viewer, options.workItemAssignees ?? {}, doneSprints)
}

export function getAssignmentRows(
  items: readonly WorkItemSummary[],
  viewer: AssignmentsViewer,
  options: AssignmentRowOptions,
): AssignmentRow[] {
  const { currentIterationName, teamIterations, rolledOverItemIds, doneWindow = DEFAULT_DONE_WINDOW, workItemAssignees = {} } = options
  const previousSprintName = getPreviousSprintName(teamIterations, currentIterationName)
  const doneSprints = getDoneSprints(doneWindow, currentIterationName, teamIterations)

  return items
    .filter((item) => isListed(item, viewer, workItemAssignees, doneSprints))
    .map((item) => {
      const openPullRequests = getOpenPullRequests(item)
      const handedOff = isHandedOff(item, viewer, workItemAssignees)
      // Once it is QA's, the pull request is no longer what the viewer has to act on.
      const urgency = handedOff ? null : getUrgency(item, openPullRequests)
      return {
        item,
        moveGroup: handedOff ? 'handed' : getMoveGroup(item, openPullRequests, urgency),
        openPullRequests,
        otherPullRequestCount: Math.max((item.linkedPullRequestIds?.length ?? 0) - openPullRequests.length, 0),
        urgency,
        carriedOverFrom: rolledOverItemIds?.[item.id] ? previousSprintName : null,
        handedOff,
      }
    })
}

export type AssignmentGroup = {
  key: AssignmentGroupKey
  rows: AssignmentRow[]
  /** Summed effort of the rows; items without an estimate count as zero. */
  effort: number
}

/** The group the row belongs in under the grouping. */
export function getAssignmentGroupKey(row: AssignmentRow, grouping: AssignmentGrouping): AssignmentGroupKey {
  return grouping === 'move' ? row.moveGroup : row.item.status
}

/**
 * Rows held in the group they were in after an edit has changed where they belong, so a row does not jump away from the
 * cursor while the user is working on it. The pins end at the next refresh.
 */
export type GroupPins = {
  /** The sync the groups were tracked in. A new sync, grouping or load ends every pin. */
  syncKey: number | null
  grouping: AssignmentGrouping
  loading: boolean
  /** The group each row belonged in when last tracked. */
  groups: ReadonlyMap<number, AssignmentGroupKey>
  /** The group each held row stays in; its own group is in `groups`. */
  pins: ReadonlyMap<number, AssignmentGroupKey>
}

function sameEntries<Key, Value>(left: ReadonlyMap<Key, Value>, right: ReadonlyMap<Key, Value>): boolean {
  return left.size === right.size && [...left].every(([key, value]) => right.get(key) === value)
}

/**
 * Follows the rows' groups from one render to the next. Within one sync, a row whose group changes is pinned to the one
 * it had, until a refresh or until it moves back. Returns `previous` itself when nothing changed.
 */
export function trackGroupPins(
  previous: GroupPins | null,
  rows: readonly AssignmentRow[],
  grouping: AssignmentGrouping,
  syncKey: number | null,
  loading: boolean,
): GroupPins {
  const groups = new Map(rows.map((row) => [row.item.id, getAssignmentGroupKey(row, grouping)]))
  // Rows that arrive with a load are the data's own grouping, not the result of an edit.
  if (!previous || previous.syncKey !== syncKey || previous.grouping !== grouping || previous.loading || loading) {
    const fresh = previous && previous.syncKey === syncKey && previous.grouping === grouping && previous.loading === loading
      && previous.pins.size === 0 && sameEntries(previous.groups, groups)
    return fresh ? previous : { syncKey, grouping, loading, groups, pins: new Map() }
  }

  const pins = new Map(previous.pins)
  for (const [id, group] of groups) {
    const before = previous.groups.get(id)
    if (before !== undefined && before !== group && !pins.has(id)) {
      pins.set(id, before)
    }
  }

  // A pin has done its job once the row is gone or back where it was held.
  for (const [id, held] of pins) {
    if (groups.get(id) === undefined || groups.get(id) === held) {
      pins.delete(id)
    }
  }

  return sameEntries(previous.groups, groups) && sameEntries(previous.pins, pins) ? previous : { ...previous, groups, pins }
}

/** The group each held row would be in without its pin, which is where it goes at the next refresh. */
export function getPendingMoves(tracked: GroupPins): ReadonlyMap<number, AssignmentGroupKey> {
  return new Map([...tracked.pins.keys()].flatMap((id) => {
    const group = tracked.groups.get(id)
    return group === undefined ? [] : [[id, group] as const]
  }))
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

/**
 * Every group of the grouping, in page order and including empty ones. Urgent rows come first, and Done is newest first.
 * A pinned row is listed in its pin's group instead of its own.
 */
export function groupAssignments(
  rows: readonly AssignmentRow[],
  grouping: AssignmentGrouping,
  pins?: ReadonlyMap<number, AssignmentGroupKey>,
): AssignmentGroup[] {
  const keys: readonly AssignmentGroupKey[] = grouping === 'move' ? MOVE_GROUPS : STATE_GROUPS
  const byKey = new Map<AssignmentGroupKey, AssignmentRow[]>(keys.map((key) => [key, []]))
  for (const row of rows) {
    byKey.get(pins?.get(row.item.id) ?? getAssignmentGroupKey(row, grouping))?.push(row)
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
  /** Effort handed off to QA, which is no longer the viewer's to finish. */
  withQa: number
  open: number
  total: number
}

/** The viewer's current-sprint effort: finished, in review, with QA after a hand-off, and everything still open. */
export function getSprintEffortSegments(rows: readonly AssignmentRow[], currentIterationName: string | null): SprintEffortSegments {
  const totals = getCurrentSprintEffortTotals(rows.filter((row) => !row.handedOff).map((row) => row.item), currentIterationName)
  const handed = getCurrentSprintEffortTotals(rows.filter((row) => row.handedOff).map((row) => row.item), currentIterationName)
  const withQa = handed.Blocked + handed.New + handed.Active + handed.Review + handed.Done
  const open = totals.Blocked + totals.New + totals.Active
  return { done: totals.Done, review: totals.Review, withQa, open, total: totals.Done + totals.Review + withQa + open }
}
