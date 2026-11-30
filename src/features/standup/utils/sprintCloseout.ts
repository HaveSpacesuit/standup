import type { SprintCloseoutCandidate, SprintCloseoutCandidates } from '../../../ado/queryEngine'
import type { TeamIterationOption, WorkItemSummary } from '../../../ado/types'
import { isWorkItemWriteAccessError, WorkItemConflictError, WorkItemPreconditionError } from '../../../ado/workItemUpdateApi'
import type { ProjectWorkItemState } from '../../../ado/workItemTypesApi'
import resolveStatusFromStateAndTags, { resolveMatchingTagRules, type TagRule, type WorkItemStatus } from '../../../ado/workItemStatus'
import { parseDateOnly } from './dateOnly'
import { formatSprintDate, getSprintProgress } from './sprintDates'

/** Each work item type's states, keyed by lower-cased type name. */
export type StatesByType = Readonly<Record<string, readonly ProjectWorkItemState[]>>

/** What a close-out does with an item, by its state's category: done stays, removed is left alone, the rest moves. */
export type CloseoutStateKind = 'open' | 'done' | 'removed'

const sameText = (left?: string | null, right?: string | null) => (left ?? '').trim().toLowerCase() === (right ?? '').trim().toLowerCase()

export function plural(count: number, word: string, many = `${word}s`): string {
  return `${count} ${count === 1 ? word : many}`
}

/** "a", "a and b", "a, b and c" */
export function listJoin(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? ''
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
}

function lastSegment(path: string): string {
  return path.split('\\').filter(Boolean).pop() ?? path
}

function categoryKind(category: string): CloseoutStateKind {
  const normalized = category.trim().toLowerCase()
  return normalized === 'completed' ? 'done' : normalized === 'removed' ? 'removed' : 'open'
}

function statesOf(statesByType: StatesByType, workItemType: string | undefined): readonly ProjectWorkItemState[] | undefined {
  return workItemType ? statesByType[workItemType.trim().toLowerCase()] : undefined
}

const FALLBACK_DONE_STATES = new Set(['closed', 'completed', 'done'])

/**
 * Decided by the category Azure DevOps gives the item's state for its type: Completed is done, Removed is left alone,
 * and Proposed, In Progress and Resolved move. Falls back to the state's name when the type's states are unknown.
 */
export function getCloseoutStateKind(item: Pick<WorkItemSummary, 'state' | 'workItemType'>, statesByType: StatesByType): CloseoutStateKind {
  const match = statesOf(statesByType, item.workItemType)?.find((state) => sameText(state.name, item.state))
  if (match) return categoryKind(match.category)
  const state = (item.state ?? '').trim().toLowerCase()
  return state === 'removed' ? 'removed' : FALLBACK_DONE_STATES.has(state) ? 'done' : 'open'
}

/**
 * The states an item may be in when it moves: its type's states of the given kind, so one finished or removed since the
 * review is left where it is. Only the reviewed state when the type's states are unknown; nothing when that is too.
 */
export function getStatesOfKind(
  item: Pick<WorkItemSummary, 'state' | 'workItemType'>,
  statesByType: StatesByType,
  kind: CloseoutStateKind,
): string[] | undefined {
  const states = statesOf(statesByType, item.workItemType)
  if (states?.length) return states.filter((state) => categoryKind(state.category) === kind).map((state) => state.name)
  return item.state?.trim() ? [item.state] : undefined
}

function pluralType(type: string): string {
  if (/[^aeiou]y$/i.test(type)) return `${type.slice(0, -1)}ies`
  if (/(s|x|z|ch|sh)$/i.test(type)) return `${type}es`
  return `${type}s`
}

/** Why the board does not show the item, or undefined when it does. */
export function getBoardHiddenReason(
  item: Pick<WorkItemSummary, 'workItemType' | 'tags'>,
  boardWorkItemTypes: readonly string[],
  tagRules: TagRule[],
): string | undefined {
  const type = item.workItemType?.trim()
  if (boardWorkItemTypes.length > 0 && !boardWorkItemTypes.some((shown) => sameText(shown, type))) {
    return `${type ? pluralType(type) : 'Items without a type'} aren't shown on the board`
  }
  const rule = resolveMatchingTagRules(item.tags?.join(';') ?? '', tagRules).find((match) => match.action === 'unlisted')
  return rule ? `Tag rule: “${rule.tag}” is Unlisted` : undefined
}

// ─── Sprints ─────────────────────────────────────────────────────────────────

const timeOf = (value: string | undefined): number => parseDateOnly(value)?.getTime() ?? Number.NaN
const TIME_FRAME_ORDER: Record<TeamIterationOption['timeFrame'], number> = { past: 0, current: 1, future: 2 }

/** Earliest first, by start date; sprints without dates by time frame, then in the order Azure DevOps lists them. */
export function sortIterations(iterations: readonly TeamIterationOption[]): TeamIterationOption[] {
  return iterations
    .map((iteration, index) => ({ iteration, index }))
    .sort((left, right) => {
      const leftStart = timeOf(left.iteration.startDate)
      const rightStart = timeOf(right.iteration.startDate)
      if (!Number.isNaN(leftStart) && !Number.isNaN(rightStart) && leftStart !== rightStart) return leftStart - rightStart
      const frames = TIME_FRAME_ORDER[left.iteration.timeFrame] - TIME_FRAME_ORDER[right.iteration.timeFrame]
      return frames || left.index - right.index
    })
    .map(({ iteration }) => iteration)
}

function findIteration(iterations: readonly TeamIterationOption[], path: string | null | undefined): TeamIterationOption | undefined {
  return path ? iterations.find((iteration) => sameText(iteration.path, path)) : undefined
}

export function getCurrentIteration(iterations: readonly TeamIterationOption[]): TeamIterationOption | undefined {
  return iterations.find((iteration) => iteration.timeFrame === 'current')
}

/** The sprint right after the given one, where its unfinished work goes and its backports come from. */
export function getNextIteration(iterations: readonly TeamIterationOption[], sprint: TeamIterationOption): TeamIterationOption | null {
  const sorted = sortIterations(iterations)
  const index = sorted.findIndex((iteration) => sameText(iteration.path, sprint.path))
  return index >= 0 ? sorted[index + 1] ?? null : null
}

export function getPreviousIteration(iterations: readonly TeamIterationOption[], sprint: TeamIterationOption): TeamIterationOption | null {
  const sorted = sortIterations(iterations)
  const index = sorted.findIndex((iteration) => sameText(iteration.path, sprint.path))
  return index > 0 ? sorted[index - 1] : null
}

function hasStarted(iteration: TeamIterationOption, today: Date): boolean {
  const start = timeOf(iteration.startDate)
  return Number.isNaN(start) ? iteration.timeFrame !== 'future' : start <= startOfDay(today).getTime()
}

function hasEnded(iteration: TeamIterationOption, today: Date): boolean {
  const finish = timeOf(iteration.finishDate)
  return Number.isNaN(finish) ? iteration.timeFrame === 'past' : finish < startOfDay(today).getTime()
}

/** Sprints that can be closed out: the current one and the last few before it, latest first. */
export function getCloseableSprints(iterations: readonly TeamIterationOption[], today = new Date(), limit = 4): TeamIterationOption[] {
  return sortIterations(iterations).filter((iteration) => hasStarted(iteration, today)).reverse().slice(0, limit)
}

/** Where unfinished work can go: sprints after the closing one that have not ended, soonest first. */
export function getCloseoutTargets(
  iterations: readonly TeamIterationOption[],
  closing: TeamIterationOption,
  today = new Date(),
  limit = 6,
): TeamIterationOption[] {
  const sorted = sortIterations(iterations)
  const index = sorted.findIndex((iteration) => sameText(iteration.path, closing.path))
  return (index >= 0 ? sorted.slice(index + 1) : []).filter((iteration) => !hasEnded(iteration, today)).slice(0, limit)
}

/** A place unfinished work can move to: a sprint, or the team's backlog. */
export type CloseoutDestination = {
  path: string
  name: string
  startDate?: string
  finishDate?: string
  isBacklog?: boolean
}

export function getBacklogDestination(backlogPath: string): CloseoutDestination | null {
  const path = backlogPath.trim()
  return path ? { path, name: `${lastSegment(path)} (no sprint)`, isBacklog: true } : null
}

export function getCloseoutDestinations(
  iterations: readonly TeamIterationOption[],
  closing: TeamIterationOption,
  backlogPath: string,
  today = new Date(),
): CloseoutDestination[] {
  const sprints: CloseoutDestination[] = getCloseoutTargets(iterations, closing, today)
    .map(({ path, name, startDate, finishDate }) => ({ path, name, startDate, finishDate }))
  const backlog = getBacklogDestination(backlogPath)
  return backlog && !sprints.some((sprint) => sameText(sprint.path, backlog.path)) ? [...sprints, backlog] : sprints
}

/** The display name for a path: the sprint's name, the backlog's label, or the path's last segment. */
export function createPathNamer(iterations: readonly TeamIterationOption[], backlogPath: string): (path: string | undefined) => string {
  const backlog = getBacklogDestination(backlogPath)
  return (path) => {
    if (!path?.trim()) return 'no sprint'
    if (backlog && sameText(path, backlog.path)) return backlog.name
    return findIteration(iterations, path)?.name ?? lastSegment(path)
  }
}

// ─── Timing ──────────────────────────────────────────────────────────────────

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: 'long' })
const WEEKDAY_DATE = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'short', day: 'numeric' })

/** "Friday" within the last or next six days, else "Nov 14". */
export function formatNearDay(date: Date, today = new Date()): string {
  const days = Math.round((startOfDay(date).getTime() - startOfDay(today).getTime()) / 86_400_000)
  return Math.abs(days) <= 6 ? WEEKDAY.format(date) : formatSprintDate(date)
}

/** "Monday, Nov 17" */
export function formatWeekdayDate(date: Date): string {
  return WEEKDAY_DATE.format(date)
}

export type CloseoutTiming =
  /** Working days remain after today; closing now needs an explicit confirmation. */
  | { status: 'early'; daysLeft: number; finish: Date }
  | { status: 'lastDay' }
  | { status: 'ended'; finish: Date }
  | { status: 'upcoming' }
  | { status: 'unknown' }

export function getCloseoutTiming(sprint: Pick<TeamIterationOption, 'startDate' | 'finishDate'>, today = new Date()): CloseoutTiming {
  const progress = getSprintProgress(sprint.startDate, sprint.finishDate, today)
  const finish = parseDateOnly(sprint.finishDate)
  if (progress.status === 'active') {
    return progress.daysLeft > 1 && finish ? { status: 'early', daysLeft: progress.daysLeft, finish } : { status: 'lastDay' }
  }
  if (progress.status === 'ended' && finish) return { status: 'ended', finish }
  if (progress.status === 'upcoming') return { status: 'upcoming' }
  return { status: 'unknown' }
}

/** "3 working days left, including today", "last day", "ended Friday"; empty when the dates are unknown. */
export function describeCloseoutTiming(timing: CloseoutTiming, today = new Date()): string {
  switch (timing.status) {
    case 'early': return `${plural(timing.daysLeft, 'working day')} left, including today`
    case 'lastDay': return 'last day'
    case 'ended': return `ended ${formatNearDay(timing.finish, today)}`
    case 'upcoming': return 'not started'
    default: return ''
  }
}

/** When the destination sprint started, if it already has, so carried-over work counts as added there. */
export function getStartedOn(destination: Pick<CloseoutDestination, 'startDate' | 'isBacklog'>, today = new Date()): Date | null {
  if (destination.isBacklog) return null
  const start = parseDateOnly(destination.startDate)
  return start && start.getTime() <= startOfDay(today).getTime() ? start : null
}

// ─── Plan ────────────────────────────────────────────────────────────────────

export type CloseoutNoteTone = 'neutral' | 'info' | 'attention' | 'critical' | 'positive'
export type CloseoutNoteIcon = 'hidden' | 'parent' | 'history' | 'pull-request' | 'unassigned' | 'blocked' | 'done' | 'late' | 'tag'
export type CloseoutNote = { tone: CloseoutNoteTone; icon: CloseoutNoteIcon; text: string }

export type CloseoutGroup = 'carry' | 'hidden' | 'backport' | 'staysDone' | 'leftAlone'

export type CloseoutRow = {
  item: SprintCloseoutCandidate
  group: CloseoutGroup
  /** The board column for the item, by its state and the board's tag rules. */
  status: WorkItemStatus
  notes: CloseoutNote[]
  /** Checked when the review opens: every unfinished item, and work in the next sprint done while this one ran. */
  defaultChecked: boolean
  /** A parent also carried over, which this item follows unless it is given its own destination. */
  parentRowId?: number
  /** For a row that may move, the states it may still be in when it does. */
  stateIn?: string[]
}

export type SprintCloseoutPlan = {
  closing: TeamIterationOption
  /** The sprint after the closing one, where backports come from. */
  next: TeamIterationOption | null
  carry: CloseoutRow[]
  hidden: CloseoutRow[]
  backport: CloseoutRow[]
  staysDone: CloseoutRow[]
  leftAlone: CloseoutRow[]
  /** Items in the next sprint that are not done and stay there. */
  nextOpenCount: number
}

export type PlanSprintCloseoutInput = {
  closing: TeamIterationOption
  next: TeamIterationOption | null
  candidates: SprintCloseoutCandidates
  statesByType: StatesByType
  /** The types the board shows; every type when empty. */
  boardWorkItemTypes: readonly string[]
  tagRules: TagRule[]
  /** What the board already knows about the items, for their open pull requests. */
  boardItems?: readonly WorkItemSummary[]
  /** Items carried into the closing sprint from the sprint before, and that sprint's name. */
  rolledOver?: { ids: Readonly<Record<number, boolean>>; fromName: string }
  today?: Date
}

const STATUS_ORDER: Record<WorkItemStatus, number> = { Review: 0, Active: 1, Blocked: 2, New: 3, Done: 4 }

/** Keeps the board's order (closest to done first), with each child right after its parent. */
function nestRows(rows: CloseoutRow[]): CloseoutRow[] {
  const sorted = [...rows].sort((left, right) => STATUS_ORDER[left.status] - STATUS_ORDER[right.status] || left.item.id - right.item.id)
  const ids = new Set(sorted.map((row) => row.item.id))
  const children = new Map<number, CloseoutRow[]>()
  for (const row of sorted) {
    if (row.parentRowId && ids.has(row.parentRowId)) children.set(row.parentRowId, [...children.get(row.parentRowId) ?? [], row])
  }
  const result: CloseoutRow[] = []
  const seen = new Set<number>()
  const visit = (row: CloseoutRow) => {
    if (seen.has(row.item.id)) return
    seen.add(row.item.id)
    result.push(row)
    for (const child of children.get(row.item.id) ?? []) visit(child)
  }
  for (const row of sorted) if (!row.parentRowId || !ids.has(row.parentRowId)) visit(row)
  // A parent cycle has no root; its rows are still listed.
  for (const row of sorted) visit(row)
  return result
}

function completedRelativeTo(completedAt: string | undefined, sprint: TeamIterationOption): 'before' | 'during' | 'after' | 'unknown' {
  const done = completedAt ? new Date(completedAt) : null
  if (!done || Number.isNaN(done.getTime())) return 'unknown'
  const day = startOfDay(done).getTime()
  const start = timeOf(sprint.startDate)
  const finish = timeOf(sprint.finishDate)
  if (!Number.isNaN(start) && day < start) return 'before'
  if (!Number.isNaN(finish) && day > finish) return 'after'
  return 'during'
}

export function planSprintCloseout(input: PlanSprintCloseoutInput): SprintCloseoutPlan {
  const { closing, next, candidates, statesByType, boardWorkItemTypes, tagRules, rolledOver } = input
  const boardById = new Map((input.boardItems ?? []).map((item) => [item.id, item]))
  const kindOf = (item: SprintCloseoutCandidate) => getCloseoutStateKind(item, statesByType)
  const statusOf = (item: SprintCloseoutCandidate) => resolveStatusFromStateAndTags(item.state, item.tags?.join(';') ?? '', tagRules)
  const row = (item: SprintCloseoutCandidate, group: CloseoutGroup, extra: Partial<CloseoutRow> = {}): CloseoutRow => ({
    item, group, status: statusOf(item), notes: [], defaultChecked: false, ...extra,
  })

  const open = candidates.closing.filter((item) => kindOf(item) === 'open')
  const openIds = new Set(open.map((item) => item.id))
  const carry: CloseoutRow[] = []
  const hidden: CloseoutRow[] = []
  for (const item of open) {
    const hiddenReason = getBoardHiddenReason(item, boardWorkItemTypes, tagRules)
    const status = statusOf(item)
    const notes: CloseoutNote[] = []
    if (hiddenReason) notes.push({ tone: 'info', icon: 'hidden', text: hiddenReason })
    if (status === 'Blocked') notes.push({ tone: 'critical', icon: 'blocked', text: 'Blocked' })
    if (status === 'Done') notes.push({ tone: 'attention', icon: 'tag', text: `Shown as Done by a tag rule, but ${item.state ?? 'its state'} isn't done` })
    if (rolledOver?.ids[item.id]) notes.push({ tone: 'attention', icon: 'history', text: `Carried over from ${rolledOver.fromName}` })
    const pullRequests = boardById.get(item.id)?.activePullRequests ?? item.activePullRequests ?? []
    if (pullRequests.length === 1) notes.push({ tone: 'info', icon: 'pull-request', text: `PR ${pullRequests[0].id} open` })
    else if (pullRequests.length > 1) notes.push({ tone: 'info', icon: 'pull-request', text: `${pullRequests.length} open PRs` })
    if (!item.assignedTo) notes.push({ tone: 'attention', icon: 'unassigned', text: 'Unassigned' })
    const target = hiddenReason ? hidden : carry
    target.push(row(item, hiddenReason ? 'hidden' : 'carry', {
      notes,
      defaultChecked: true,
      parentRowId: item.parentId && openIds.has(item.parentId) ? item.parentId : undefined,
      stateIn: getStatesOfKind(item, statesByType, 'open'),
    }))
  }

  const backport: CloseoutRow[] = []
  let nextOpenCount = 0
  for (const item of next ? candidates.next : []) {
    const kind = kindOf(item)
    if (kind === 'open') nextOpenCount += 1
    if (kind !== 'done') continue
    const when = completedRelativeTo(item.completedAt, closing)
    const doneOn = item.completedAt ? formatSprintDate(new Date(item.completedAt)) : ''
    const note: CloseoutNote = when === 'during'
      ? { tone: 'positive', icon: 'done', text: `Done ${doneOn}, during ${closing.name}` }
      : when === 'after'
        ? { tone: 'attention', icon: 'late', text: `Done ${doneOn}, after ${closing.name} ended` }
        : when === 'before'
          ? { tone: 'attention', icon: 'late', text: `Done ${doneOn}, before ${closing.name} started` }
          : { tone: 'attention', icon: 'late', text: 'Done, date unknown' }
    backport.push(row(item, 'backport', {
      notes: [note],
      defaultChecked: when === 'during',
      stateIn: getStatesOfKind(item, statesByType, 'done'),
    }))
  }

  const byId = (left: CloseoutRow, right: CloseoutRow) => left.item.id - right.item.id
  return {
    closing,
    next,
    carry: nestRows(carry),
    hidden: nestRows(hidden),
    backport: backport.sort((left, right) => (left.defaultChecked === right.defaultChecked ? byId(left, right) : left.defaultChecked ? -1 : 1)),
    staysDone: candidates.closing.filter((item) => kindOf(item) === 'done').map((item) => row(item, 'staysDone')).sort(byId),
    leftAlone: candidates.closing.filter((item) => kindOf(item) === 'removed').map((item) => row(item, 'leftAlone')).sort(byId),
    nextOpenCount,
  }
}

export function getMovableRows(plan: SprintCloseoutPlan): CloseoutRow[] {
  return [...plan.carry, ...plan.hidden, ...plan.backport]
}

// ─── Selection and moves ─────────────────────────────────────────────────────

export type CloseoutSelection = {
  checked: Readonly<Record<number, boolean>>
  /** Destinations chosen for single unfinished items; the rest go to the target, or follow their parent. */
  destinations: Readonly<Record<number, string>>
}

/** The review's defaults, keeping whatever was chosen for rows still listed, as after a re-check. */
export function getDefaultSelection(plan: SprintCloseoutPlan, previous?: CloseoutSelection): CloseoutSelection {
  const checked: Record<number, boolean> = {}
  const destinations: Record<number, string> = {}
  for (const row of getMovableRows(plan)) {
    const id = row.item.id
    checked[id] = previous && Object.hasOwn(previous.checked, id) ? previous.checked[id] : row.defaultChecked
    if (row.group !== 'backport' && previous?.destinations[id]) destinations[id] = previous.destinations[id]
  }
  return { checked, destinations }
}

/** Where an unfinished row goes, or null when it is unchecked and stays in the closing sprint. */
export function getCarryDestination(
  plan: SprintCloseoutPlan,
  selection: CloseoutSelection,
  targetPath: string,
  id: number,
): string | null {
  const rows = new Map([...plan.carry, ...plan.hidden].map((row) => [row.item.id, row]))
  const seen = new Set<number>()
  const resolve = (rowId: number): string | null => {
    if (!selection.checked[rowId]) return null
    const chosen = selection.destinations[rowId]
    if (chosen) return chosen
    const parentId = rows.get(rowId)?.parentRowId
    if (parentId && !seen.has(parentId)) {
      seen.add(rowId)
      const parent = resolve(parentId)
      if (parent) return parent
    }
    return targetPath
  }
  return rows.has(id) ? resolve(id) : null
}

/** True when the row follows its parent's destination, which is moving. */
export function followsParent(selection: CloseoutSelection, row: CloseoutRow): boolean {
  return Boolean(row.parentRowId && selection.checked[row.item.id] && !selection.destinations[row.item.id] && selection.checked[row.parentRowId])
}

export type CloseoutMoveKind = 'carry' | 'backport'

export type CloseoutMove = {
  id: number
  title: string
  workItemType?: string
  kind: CloseoutMoveKind
  from: string
  to: string
  /** The states the item may still be in when it moves. */
  stateIn?: string[]
}

export function getCloseoutMoves(plan: SprintCloseoutPlan, selection: CloseoutSelection, targetPath: string): CloseoutMove[] {
  const base = (row: CloseoutRow) => ({ id: row.item.id, title: row.item.title, workItemType: row.item.workItemType, stateIn: row.stateIn })
  const carry = [...plan.carry, ...plan.hidden].flatMap((row): CloseoutMove[] => {
    const to = getCarryDestination(plan, selection, targetPath, row.item.id)
    return to ? [{ ...base(row), kind: 'carry', from: plan.closing.path, to }] : []
  })
  const backport = plan.next
    ? plan.backport.filter((row) => selection.checked[row.item.id]).map((row): CloseoutMove => ({ ...base(row), kind: 'backport', from: plan.next!.path, to: plan.closing.path }))
    : []
  return [...carry, ...backport]
}

/** Unfinished rows left unchecked, which stay in the closing sprint. */
export function getStayingUnfinished(plan: SprintCloseoutPlan, selection: CloseoutSelection, targetPath: string): CloseoutRow[] {
  return [...plan.carry, ...plan.hidden].filter((row) => !getCarryDestination(plan, selection, targetPath, row.item.id))
}

export function sumEffort(items: readonly { effort?: number }[]): number {
  return items.reduce((sum, item) => sum + (typeof item.effort === 'number' ? item.effort : 0), 0)
}

/** "11 items to Sprint 43, 2 to Sprint 44": counts per destination, in `order`, then any others. */
export function describeDestinations(
  moves: readonly Pick<CloseoutMove, 'to'>[],
  nameOf: (path: string) => string,
  order: readonly string[],
  { withItems = false }: { withItems?: boolean } = {},
): string[] {
  const counts = new Map<string, { path: string; count: number }>()
  for (const move of moves) {
    const key = move.to.trim().toLowerCase()
    counts.set(key, { path: move.to, count: (counts.get(key)?.count ?? 0) + 1 })
  }
  const rank = (path: string) => {
    const index = order.findIndex((entry) => sameText(entry, path))
    return index < 0 ? order.length : index
  }
  return [...counts.values()]
    .sort((left, right) => rank(left.path) - rank(right.path))
    .map(({ path, count }, index) => `${index === 0 && withItems ? plural(count, 'item') : count} to ${nameOf(path)}`)
}

/** "Moves 11 items to Sprint 43 and 2 into Sprint 42." */
export function describeCloseoutMoves(moves: readonly CloseoutMove[], closingName: string, nameOf: (path: string) => string, order: readonly string[]): string {
  const parts = describeDestinations(moves.filter((move) => move.kind === 'carry'), nameOf, order, { withItems: true })
  const backports = moves.filter((move) => move.kind === 'backport').length
  if (backports) parts.push(`${parts.length ? backports : plural(backports, 'item')} into ${closingName}`)
  return parts.length ? `Moves ${listJoin(parts)}.` : 'Nothing is selected to move.'
}

// ─── Run ─────────────────────────────────────────────────────────────────────

export type CloseoutRunStatus = 'pending' | 'moving' | 'moved' | 'skipped' | 'failed' | 'notstarted'

export type CloseoutRunRow = CloseoutMove & {
  status: CloseoutRunStatus
  /** Why it was skipped or failed. */
  why?: string
}

export function startCloseoutRun(moves: readonly CloseoutMove[]): CloseoutRunRow[] {
  return moves.map((move) => ({ ...move, status: 'pending' }))
}

/** Sets rows of one status back to waiting, to retry failed items or move the ones a stop left. */
export function requeueCloseoutRows(rows: readonly CloseoutRunRow[], status: 'failed' | 'notstarted'): CloseoutRunRow[] {
  return rows.map((row) => (row.status === status ? { ...row, status: 'pending', why: undefined } : row))
}

export function countCloseoutRows(rows: readonly CloseoutRunRow[]): Record<CloseoutRunStatus, number> {
  const counts: Record<CloseoutRunStatus, number> = { pending: 0, moving: 0, moved: 0, skipped: 0, failed: 0, notstarted: 0 }
  for (const row of rows) counts[row.status] += 1
  return counts
}

export type CloseoutMoveOutcome = { status: 'skipped' | 'failed'; why: string; stopRun?: boolean }

/**
 * Skipped when the item changed since the review, so the other person's change stands; failed otherwise. A missing
 * write scope fails every item alike, so the run stops there.
 */
export function classifyCloseoutError(
  error: unknown,
  row: Pick<CloseoutMove, 'from'>,
  nameOf: (path: string | undefined) => string,
  { since = 'the review' }: { since?: string } = {},
): CloseoutMoveOutcome {
  if (error instanceof WorkItemPreconditionError) {
    return { status: 'skipped', why: `${error.current.state ?? 'Its state changed'} since ${since}, so it stays in ${nameOf(row.from)}.` }
  }
  if (error instanceof WorkItemConflictError) {
    return { status: 'skipped', why: `Now in ${nameOf(error.current.iterationPath)}. Someone moved it after ${since}.` }
  }
  const message = error instanceof Error && error.message ? error.message : 'The move failed for an unknown reason.'
  return isWorkItemWriteAccessError(error) ? { status: 'failed', why: message, stopRun: true } : { status: 'failed', why: message }
}

export type RunCloseoutOptions = {
  /** Called with a new array whenever a row changes. */
  onChange: (rows: CloseoutRunRow[]) => void
  /** Checked before each item; true ends the run after the item in progress. */
  shouldStop: () => boolean
  classify: (error: unknown, row: CloseoutRunRow) => CloseoutMoveOutcome
}

/**
 * Moves the waiting rows one at a time, so a stop always lands between items. Rows left waiting when it stops, or when
 * a missing write scope ends it, are marked not started.
 */
export async function runCloseoutMoves(
  initial: readonly CloseoutRunRow[],
  move: (row: CloseoutRunRow) => Promise<void>,
  { onChange, shouldStop, classify }: RunCloseoutOptions,
): Promise<CloseoutRunRow[]> {
  let rows = [...initial]
  const update = (index: number, next: Partial<CloseoutRunRow>) => {
    rows = rows.map((row, at) => (at === index ? { ...row, ...next } : row))
    onChange(rows)
  }
  const stopRest = () => {
    rows = rows.map((row) => (row.status === 'pending' ? { ...row, status: 'notstarted' } : row))
    onChange(rows)
  }
  for (let index = 0; index < rows.length; index += 1) {
    if (rows[index].status !== 'pending') continue
    if (shouldStop()) {
      stopRest()
      break
    }
    update(index, { status: 'moving' })
    try {
      await move(rows[index])
      update(index, { status: 'moved', why: undefined })
    } catch (error) {
      const outcome = classify(error, rows[index])
      update(index, { status: outcome.status, why: outcome.why })
      if (outcome.stopRun) {
        stopRest()
        break
      }
    }
  }
  return rows
}

/** "11 carried over to Sprint 43 · 2 backported · 1 skipped" */
export function describeCloseoutRun(rows: readonly CloseoutRunRow[], nameOf: (path: string) => string, order: readonly string[]): string {
  const moved = rows.filter((row) => row.status === 'moved')
  const parts = describeDestinations(moved.filter((row) => row.kind === 'carry'), nameOf, order)
    .map((part, index) => (index === 0 ? part.replace(' to ', ' carried over to ') : part))
  const counts = countCloseoutRows(rows)
  const backported = moved.filter((row) => row.kind === 'backport').length
  if (backported) parts.push(`${backported} backported`)
  if (counts.skipped) parts.push(`${counts.skipped} skipped`)
  if (counts.failed) parts.push(`${counts.failed} failed`)
  if (counts.notstarted) parts.push(`${counts.notstarted} not started`)
  return parts.length ? parts.join(' · ') : 'Nothing moved'
}

// ─── Undo record ─────────────────────────────────────────────────────────────

export type CloseoutRecordMove = Pick<CloseoutMove, 'id' | 'title' | 'workItemType' | 'kind' | 'from' | 'to'>

/** What the last close-out moved, so it can be undone. */
export type CloseoutRecord = {
  closingPath: string
  closingName: string
  /** When the close-out ran, as an ISO timestamp. */
  at: string
  moves: CloseoutRecordMove[]
  /** It was stopped before every item moved. */
  stopped?: boolean
  /** The Sprint view's banner, which offers Undo, was dismissed. */
  dismissed?: boolean
}

export type SprintCloseoutMemory = {
  /** Sprints closed out, so the nudge stops asking; most recent last. */
  closedPaths: string[]
  /** Sprints whose nudge was hidden. */
  hiddenNudgePaths: string[]
  last: CloseoutRecord | null
}

const MAX_REMEMBERED_SPRINTS = 20
export const EMPTY_SPRINT_CLOSEOUT_MEMORY: SprintCloseoutMemory = { closedPaths: [], hiddenNudgePaths: [], last: null }

export function sprintCloseoutStorageKey(teamId: string): string {
  return `standup:sprint-closeout:${teamId}`
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0

function parseRecordMove(value: unknown): CloseoutRecordMove | null {
  if (!value || typeof value !== 'object') return null
  const move = value as Record<string, unknown>
  if (!Number.isSafeInteger(move.id) || !isText(move.from) || !isText(move.to) || (move.kind !== 'carry' && move.kind !== 'backport')) return null
  return {
    id: move.id as number,
    title: typeof move.title === 'string' ? move.title : `Work item ${move.id}`,
    ...(isText(move.workItemType) ? { workItemType: move.workItemType } : {}),
    kind: move.kind,
    from: move.from,
    to: move.to,
  }
}

export function parseSprintCloseoutMemory(stored: string | null): SprintCloseoutMemory {
  try {
    const parsed = JSON.parse(stored ?? 'null') as Record<string, unknown> | null
    if (!parsed || typeof parsed !== 'object') return EMPTY_SPRINT_CLOSEOUT_MEMORY
    const paths = (value: unknown) => (Array.isArray(value) ? value.filter(isText).slice(-MAX_REMEMBERED_SPRINTS) : [])
    const last = parsed.last as Record<string, unknown> | null | undefined
    const moves = Array.isArray(last?.moves) ? last.moves.map(parseRecordMove).filter((move): move is CloseoutRecordMove => move !== null) : []
    return {
      closedPaths: paths(parsed.closedPaths),
      hiddenNudgePaths: paths(parsed.hiddenNudgePaths),
      last: last && isText(last.closingPath) && isText(last.at) && moves.length > 0
        ? {
            closingPath: last.closingPath,
            closingName: isText(last.closingName) ? last.closingName : lastSegment(last.closingPath),
            at: last.at,
            moves,
            ...(last.stopped === true ? { stopped: true } : {}),
            ...(last.dismissed === true ? { dismissed: true } : {}),
          }
        : null,
    }
  } catch {
    return EMPTY_SPRINT_CLOSEOUT_MEMORY
  }
}

export function loadSprintCloseoutMemory(teamId: string): SprintCloseoutMemory {
  try {
    return parseSprintCloseoutMemory(localStorage.getItem(sprintCloseoutStorageKey(teamId)))
  } catch {
    return EMPTY_SPRINT_CLOSEOUT_MEMORY
  }
}

/** Saves the team's memory and returns it, so the page updates even when storage is unavailable. */
export function saveSprintCloseoutMemory(teamId: string, memory: SprintCloseoutMemory): SprintCloseoutMemory {
  const next = {
    ...memory,
    closedPaths: memory.closedPaths.slice(-MAX_REMEMBERED_SPRINTS),
    hiddenNudgePaths: memory.hiddenNudgePaths.slice(-MAX_REMEMBERED_SPRINTS),
  }
  try {
    localStorage.setItem(sprintCloseoutStorageKey(teamId), JSON.stringify(next))
  } catch {
    // Kept for this session only.
  }
  return next
}

export function addRememberedPath(paths: readonly string[], path: string): string[] {
  return [...paths.filter((entry) => !sameText(entry, path)), path]
}

export function removeRememberedPath(paths: readonly string[], path: string): string[] {
  return paths.filter((entry) => !sameText(entry, path))
}

export function hasRememberedPath(paths: readonly string[], path: string): boolean {
  return paths.some((entry) => sameText(entry, path))
}

/** Adds a run's moved items to the record of the close-out it belongs to, or starts a new record. */
export function recordCloseoutRun(
  previous: CloseoutRecord | null,
  closing: Pick<TeamIterationOption, 'path' | 'name'>,
  at: string,
  rows: readonly CloseoutRunRow[],
): CloseoutRecord | null {
  const moved = rows.filter((row) => row.status === 'moved')
    .map(({ id, title, workItemType, kind, from, to }): CloseoutRecordMove => ({ id, title, ...(workItemType ? { workItemType } : {}), kind, from, to }))
  const same = previous && previous.at === at && sameText(previous.closingPath, closing.path)
  const kept = same ? previous.moves.filter((move) => !moved.some((entry) => entry.id === move.id)) : []
  const moves = [...kept, ...moved]
  if (moves.length === 0) return same ? null : previous
  return {
    closingPath: closing.path,
    closingName: closing.name,
    at,
    moves,
    ...(rows.some((row) => row.status === 'notstarted') ? { stopped: true } : {}),
  }
}

// ─── Undo ────────────────────────────────────────────────────────────────────

export type CloseoutUndoRow = {
  move: CloseoutRecordMove
  item?: SprintCloseoutCandidate
  /** Moved or deleted since the close-out, so undo leaves it alone. */
  changed: boolean
}

export function planCloseoutUndo(record: CloseoutRecord, items: readonly SprintCloseoutCandidate[]): CloseoutUndoRow[] {
  const byId = new Map(items.map((item) => [item.id, item]))
  return record.moves.map((move) => {
    const item = byId.get(move.id)
    return { move, item, changed: !item || !sameText(item.iterationPath, move.to) }
  })
}

/** Moves each checked, unchanged item back where it was; only Iteration Path, with no state condition. */
export function getUndoMoves(rows: readonly CloseoutUndoRow[], checked: Readonly<Record<number, boolean>>): CloseoutMove[] {
  return rows
    .filter((row) => !row.changed && checked[row.move.id])
    .map(({ move, item }) => ({ id: move.id, title: item?.title ?? move.title, workItemType: item?.workItemType ?? move.workItemType, kind: move.kind, from: move.to, to: move.from }))
}

/** The record after an undo: what was moved back is gone; null when nothing is left to undo. */
export function recordCloseoutUndo(record: CloseoutRecord, rows: readonly CloseoutRunRow[]): CloseoutRecord | null {
  const undone = new Set(rows.filter((row) => row.status === 'moved').map((row) => row.id))
  const moves = record.moves.filter((move) => !undone.has(move.id))
  return moves.length ? { ...record, moves } : null
}

// ─── Nudge ───────────────────────────────────────────────────────────────────

export type CloseoutNudgeCandidate = {
  sprint: TeamIterationOption
  /** `ending`: the current sprint's last two working days. `ended`: the first two of the sprint after it. */
  kind: 'ending' | 'ended'
}

/**
 * The sprint to remind about closing out: the current one in its last two working days, or, in the first two of a
 * sprint, the one before it. Sprints already closed out, or whose reminder was hidden, are skipped.
 */
export function getCloseoutNudgeCandidate(
  iterations: readonly TeamIterationOption[],
  memory: Pick<SprintCloseoutMemory, 'closedPaths' | 'hiddenNudgePaths'>,
  today = new Date(),
): CloseoutNudgeCandidate | null {
  const current = getCurrentIteration(iterations)
  if (!current) return null
  const settled = (path: string) => hasRememberedPath(memory.closedPaths, path) || hasRememberedPath(memory.hiddenNudgePaths, path)
  const progress = getSprintProgress(current.startDate, current.finishDate, today)
  if (progress.status !== 'active') return null
  if (progress.daysLeft <= 2 && !settled(current.path)) return { sprint: current, kind: 'ending' }
  const previous = getPreviousIteration(iterations, current)
  if (progress.day <= 2 && previous && !settled(previous.path)) return { sprint: previous, kind: 'ended' }
  return null
}

/** "Sprint 42 ends today", "… ends tomorrow", "… ends Monday", "Sprint 41 ended Friday". */
export function describeCloseoutNudge(candidate: CloseoutNudgeCandidate, today = new Date()): string {
  const { sprint, kind } = candidate
  const finish = parseDateOnly(sprint.finishDate)
  if (!finish) return kind === 'ending' ? `${sprint.name} is ending` : `${sprint.name} has ended`
  if (kind === 'ended') return `${sprint.name} ended ${formatNearDay(finish, today)}`
  const days = Math.round((startOfDay(finish).getTime() - startOfDay(today).getTime()) / 86_400_000)
  return `${sprint.name} ends ${days <= 0 ? 'today' : days === 1 ? 'tomorrow' : WEEKDAY.format(finish)}`
}
