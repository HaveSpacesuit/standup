import { toIdentityKeys, type IdentityRef } from '../../../ado/identity'
import type { SprintDaysOff, TeamIterationOption, TeamMember, WorkItemSummary } from '../../../ado/types'
import type { WorkItemStatus } from '../../../ado/workItemStatus'
import type { ProjectWorkItemState } from '../../../ado/workItemTypesApi'
import type { RankedBacklogBug } from './backlogValue'
import { formatDateKey, parseDateOnly } from './dateOnly'
import { createSprintAvailability } from './sprintAvailability'
import type { CarryOver } from './sprintCarryOver'
import type { HeadStart, HeadStartEstimator } from './sprintHeadStart'
import { summarizeRetrospective, type RetrospectiveItem, type RetrospectiveSprint, type SprintRetrospective } from './sprintRetrospective'

export const PLANNING_HISTORY_LIMIT = 5

/** The middle value, or the mean of the middle two; null when there are none. */
export function median(values: readonly number[]): number | null {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** The sprint's Monday-to-Friday days, as "YYYY-MM-DD". */
export function getSprintWeekdays(sprint: Pick<RetrospectiveSprint, 'startDate' | 'finishDate'>): string[] {
  const start = parseDateOnly(sprint.startDate)
  const finish = parseDateOnly(sprint.finishDate)
  if (!start || !finish) return []
  const days: string[] = []
  for (const day = new Date(start); day <= finish; day.setDate(day.getDate() + 1)) {
    if (day.getDay() !== 0 && day.getDay() !== 6) days.push(formatDateKey(day))
  }
  return days
}

const countWorkingDays = (weekdays: readonly string[], daysOff: readonly string[]) => {
  const off = new Set(daysOff)
  return weekdays.filter((day) => !off.has(day)).length
}

const NO_DAYS_OFF: SprintDaysOff = { teamDays: [], members: [] }

export type PlanningSprint = TeamIterationOption & RetrospectiveSprint

/** The current sprint and the next few with dates, soonest first. */
export function getPlanningSprints(iterations: readonly TeamIterationOption[], limit = 3): PlanningSprint[] {
  return iterations
    .filter((iteration): iteration is PlanningSprint => (iteration.timeFrame === 'current' || iteration.timeFrame === 'future')
      && Boolean(parseDateOnly(iteration.startDate) && parseDateOnly(iteration.finishDate)))
    .sort((a, b) => a.startDate.localeCompare(b.startDate))
    .slice(0, limit)
}

/** The next sprint, unless the current one started within the last two weekdays and may still be being planned. */
export function getDefaultPlanningSprint(sprints: readonly PlanningSprint[], now = new Date()): PlanningSprint | null {
  const current = sprints.find((sprint) => sprint.timeFrame === 'current')
  if (current && getSprintWeekdays({ startDate: current.startDate, finishDate: formatDateKey(now) }).length <= 2) return current
  return sprints.find((sprint) => sprint.timeFrame === 'future') ?? current ?? null
}

// ─── Original-plan completion ────────────────────────────────────────────────

export type SprintCommitment = {
  /** Kickoff effort of the planned items that were still open at kickoff and estimated. */
  committed: number
  /** Of that, the effort finished during the sprint or by weekend QA before the next sprint started. */
  completed: number
  formal: number
  weekend: number
  /** Planned, open items without a kickoff estimate; they can't enter the ratio. */
  unestimated: number
}

/** How much of the kickoff plan the sprint delivered, counting each item at its kickoff estimate. */
export function measureCommitment(items: readonly RetrospectiveItem[]): SprintCommitment {
  const totals: SprintCommitment = { committed: 0, completed: 0, formal: 0, weekend: 0, unestimated: 0 }
  for (const item of items) {
    if (!item.planned || item.outcome === 'already-done' || item.outcome === 'between-sprints') continue
    if (item.plannedEffort === undefined) {
      totals.unestimated += 1
      continue
    }
    totals.committed += item.plannedEffort
    if (item.outcome === 'completed') totals.formal += item.plannedEffort
    else if (item.weekendDoneAt !== undefined) totals.weekend += item.plannedEffort
  }
  totals.completed = totals.formal + totals.weekend
  return totals
}

export const getCommitmentShare = (commitment: SprintCommitment): number | null =>
  commitment.committed > 0 ? commitment.completed / commitment.committed : null

/** The median share of the kickoff plan completed, across the sprints that had one. */
export function getCommitmentRate(commitments: readonly SprintCommitment[]): number | null {
  return median(commitments.flatMap((commitment) => getCommitmentShare(commitment) ?? []))
}

// ─── People ──────────────────────────────────────────────────────────────────

export type MemberLookup = (identity: IdentityRef | undefined) => TeamMember | undefined

/** Finds the team member an identity refers to, by account ID, unique name, or display name. */
export function createMemberLookup(members: readonly TeamMember[]): MemberLookup {
  const byKey = new Map<string, TeamMember>()
  for (const member of members) {
    for (const key of toIdentityKeys(member)) {
      if (!byKey.has(key)) byKey.set(key, member)
    }
  }
  return (identity) => {
    for (const key of toIdentityKeys(identity)) {
      const member = byKey.get(key)
      if (member) return member
    }
    return undefined
  }
}

export type ItemDeveloper = {
  /** The team member credited with the item, if any. */
  member?: TeamMember
  name?: string
}

/**
 * The last developer before hand-off: the newest person on the item's assignment trail who is on the team and isn't a
 * tester. Without one, only a name is given, for someone outside the team.
 */
export function resolveItemDeveloper(
  item: Pick<RetrospectiveItem, 'assignmentTrail'>,
  memberFor: MemberLookup,
  isTester: (member: TeamMember) => boolean,
): ItemDeveloper {
  const newestFirst = [...item.assignmentTrail].reverse()
  for (const identity of newestFirst) {
    const member = memberFor(identity)
    if (member && !isTester(member)) return { member, name: member.displayName }
  }
  const outsider = newestFirst.find((identity) => !memberFor(identity))
  return outsider ? { name: outsider.displayName ?? outsider.uniqueName } : {}
}

// ─── Forecast ────────────────────────────────────────────────────────────────

export type BaselineSprint = {
  retrospective: SprintRetrospective
  /** Null when the sprint's days off couldn't be read; everyone then counts as working every weekday. */
  daysOff: SprintDaysOff | null
}

export type DeveloperHistory = {
  daysWorked: number
  /** Effort finished: completed items, and carried-over items weekend QA finished before the next sprint. */
  delivered: number
  sprints: number
}

/** The effort an item credits to its developer's history. */
export const getCreditedEffort = (item: RetrospectiveItem): number =>
  item.outcome === 'completed' || item.weekendDoneAt !== undefined ? item.effort ?? 0 : 0

/**
 * Each developer's days worked and effort delivered across the baseline. A developer's history starts at the first
 * baseline sprint with work credited to them, so someone who joined recently isn't measured over sprints before then.
 */
export function measureDeveloperHistory(
  baseline: readonly BaselineSprint[],
  developers: readonly TeamMember[],
  developerOf: (item: RetrospectiveItem) => TeamMember | undefined,
): Map<TeamMember, DeveloperHistory> {
  const oldestFirst = [...baseline].sort((a, b) => a.retrospective.sprint.startDate.localeCompare(b.retrospective.sprint.startDate))
  const histories = new Map<TeamMember, DeveloperHistory>()
  for (const { retrospective, daysOff } of oldestFirst) {
    const weekdays = getSprintWeekdays(retrospective.sprint)
    const availability = createSprintAvailability(daysOff ?? NO_DAYS_OFF, developers)
    const delivered = new Map<TeamMember, number>()
    for (const item of retrospective.items) {
      const developer = developerOf(item)
      if (developer) delivered.set(developer, (delivered.get(developer) ?? 0) + getCreditedEffort(item))
    }
    for (const developer of developers) {
      const history = histories.get(developer)
      if (!history && !delivered.has(developer)) continue
      const next = history ?? { daysWorked: 0, delivered: 0, sprints: 0 }
      next.daysWorked += countWorkingDays(weekdays, availability.daysOffFor(developer))
      next.delivered += delivered.get(developer) ?? 0
      next.sprints += 1
      histories.set(developer, next)
    }
  }
  return histories
}

/** Open means neither Done nor Removed; an item whose state isn't known counts as open. */
export function isOpenWorkItem(item: Pick<WorkItemSummary, 'state' | 'workItemType'>, statesByType: Record<string, ProjectWorkItemState[]>): boolean {
  const category = statesByType[(item.workItemType ?? '').toLowerCase()]
    ?.find((state) => state.name.toLowerCase() === (item.state ?? '').toLowerCase())?.category.toLowerCase()
  return category !== 'completed' && category !== 'removed'
}

export type ForecastStage = 'notStarted' | 'development' | 'review' | 'testing'

/** A QA hand-off can use a team-specific state that isn't a Review column on the board. */
export function createForecastStageLookup(testingStates: readonly string[]) {
  const normalize = (state: string) => state.trim().replace(/\s+/g, ' ').toLowerCase()
  const testing = new Set(testingStates.map(normalize).filter(Boolean))
  return (state: string, status: WorkItemStatus): ForecastStage => testing.has(normalize(state)) ? 'testing'
    : status === 'Review' ? 'review' : status === 'Active' ? 'development' : 'notStarted'
}

export type PlanRow = {
  member: TeamMember
  /** Weekdays they work in the planned sprint. */
  available: number
  /** Effort they're expected to finish; null without history to go on. */
  forecast: number | null
  /** Their share of the recommended commitment. */
  allowance: number | null
  load: number
  headStart: number
  reserve: number
  items: WorkItemSummary[]
}

export type SprintPlan = {
  /** Developers with history or scheduled work, in roster order. */
  rows: PlanRow[]
  excluded: ReadonlySet<TeamMember>
  /** Work assigned to excluded developers still counts in otherItems and the team total. */
  reassignIds: ReadonlySet<number>
  /** Expected team delivery. */
  capacity: number
  commitmentRate: number
  /** The recommended kickoff commitment. */
  goal: number
  /** Expected delivery beyond the commitment, left for work that comes up. */
  flexible: number
  /** Scheduled effort, including work no developer row holds. */
  load: number
  headStart: HeadStart | null
  /** Scheduled effort left after any validated head start, before incoming carry-over. */
  remaining: number
  carryOver: CarryOver | null
  reserve: number
  hasUnallocatedReserve: boolean
  /** Scheduled work that's unassigned, with QA, or with someone outside the team's developers. */
  otherItems: WorkItemSummary[]
  otherLoad: number
  gap: number
  unestimated: number
  /** Weekdays the developers with history work in the planned sprint. */
  developerDays: number
}

export type PlanSprintArgs = {
  developers: readonly TeamMember[]
  excluded?: ReadonlySet<TeamMember>
  histories: ReadonlyMap<TeamMember, DeveloperHistory>
  sprint: Pick<PlanningSprint, 'startDate' | 'finishDate' | 'timeFrame'>
  daysOff: SprintDaysOff | null
  commitmentRate: number
  /** The planned sprint's open work. */
  scheduled: readonly WorkItemSummary[]
  estimateHeadStart?: HeadStartEstimator
  carryOver?: CarryOver | null
  memberFor: MemberLookup
}

/** Use the same day-adjusted pace for a live plan and a replay of an earlier forecast. */
export function forecastDevelopers(
  developers: readonly TeamMember[],
  histories: ReadonlyMap<TeamMember, DeveloperHistory>,
  sprint: Pick<RetrospectiveSprint, 'startDate' | 'finishDate'>,
  daysOff: SprintDaysOff | null,
) {
  const weekdays = getSprintWeekdays(sprint)
  const availability = createSprintAvailability(daysOff ?? NO_DAYS_OFF, developers)
  return developers.map((member) => {
    const history = histories.get(member)
    const available = countWorkingDays(weekdays, availability.daysOffFor(member))
    const forecast = history && history.daysWorked > 0 ? history.delivered / history.daysWorked * available : null
    return { member, available, forecast }
  })
}

/**
 * Expected delivery is each developer's effort per day worked times their days in the planned sprint. The recommended
 * commitment keeps the share of it that kickoff plans have typically completed; the rest stays flexible.
 */
export function planSprint({ developers, excluded = new Set(), histories, sprint, daysOff, commitmentRate, scheduled, estimateHeadStart, carryOver = null, memberFor }: PlanSprintArgs): SprintPlan {
  const included = developers.filter((member) => !excluded.has(member))
  const forecasts = forecastDevelopers(included, histories, sprint, daysOff)
  const capacity = forecasts.reduce((sum, row) => sum + (row.forecast ?? 0), 0)
  const itemsByMember = new Map<TeamMember, WorkItemSummary[]>()
  const otherItems: WorkItemSummary[] = []
  const reassignIds = new Set<number>()
  for (const item of scheduled) {
    const member = memberFor(item.assignedTo)
    if (member && excluded.has(member)) reassignIds.add(item.id)
    if (member && included.includes(member)) itemsByMember.set(member, [...(itemsByMember.get(member) ?? []), item])
    else otherItems.push(item)
  }
  const effortOf = (items: readonly WorkItemSummary[]) => items.reduce((sum, item) => sum + (item.effort ?? 0), 0)

  const headStart = sprint.timeFrame === 'future' && estimateHeadStart
    ? estimateHeadStart(scheduled.filter((item) => !reassignIds.has(item.id)), daysOff ? capacity : null) : null
  const rows = forecasts.flatMap(({ member, available, forecast }): PlanRow[] => {
    const items = itemsByMember.get(member) ?? []
    const reserve = carryOver?.status === 'ready' ? carryOver.byDeveloper.get(member) ?? 0 : 0
    if (forecast === null && !items.length && !reserve) return []
    const credit = items.reduce((sum, item) => sum + (headStart?.byItem.get(item.id) ?? 0), 0)
    return [{ member, available, forecast, allowance: forecast === null ? null : forecast * commitmentRate, load: effortOf(items), headStart: credit, reserve, items }]
  })
  const goal = Math.floor(capacity * commitmentRate)
  const otherLoad = effortOf(otherItems)
  const load = rows.reduce((sum, row) => sum + row.load, 0) + otherLoad
  const remaining = load - (headStart?.credit ?? 0)
  const reserve = carryOver?.status === 'ready' ? carryOver.reserve : 0
  return {
    rows,
    excluded,
    reassignIds,
    capacity,
    commitmentRate,
    goal,
    flexible: Math.max(0, capacity - goal),
    load,
    headStart,
    remaining,
    carryOver,
    reserve,
    hasUnallocatedReserve: carryOver?.status === 'ready' && [...carryOver.byDeveloper.keys()].some((member) => !member || !included.includes(member)),
    otherItems,
    otherLoad,
    gap: goal - (remaining + reserve),
    unestimated: scheduled.filter((item) => item.effort === undefined).length,
    developerDays: rows.reduce((sum, row) => sum + (row.forecast === null ? 0 : row.available), 0),
  }
}

export type WorkloadStatus = 'out' | 'unknown' | 'none' | 'room' | 'near' | 'at' | 'above'

export const WORKLOAD_LABELS: Record<WorkloadStatus, string> = {
  out: 'Out this sprint',
  unknown: 'Not enough history',
  none: 'No work scheduled',
  room: 'Room to plan',
  near: 'Near recommended share',
  at: 'At recommended share',
  above: 'Above recommended share',
}

export const getWorkloadTotal = ({ load, headStart = 0, reserve = 0 }: Pick<PlanRow, 'load' | 'headStart' | 'reserve'>) =>
  load - headStart + reserve

/** How a developer's assigned work compares with their share of the commitment, in words rather than points. */
export function getWorkloadStatus(row: Pick<PlanRow, 'available' | 'allowance' | 'load' | 'headStart' | 'reserve'>): WorkloadStatus {
  const { available, allowance } = row
  const total = getWorkloadTotal(row)
  if (available === 0 && total <= 0) return 'out'
  if (allowance === null) return 'unknown'
  if (total <= 0) return 'none'
  const fill = allowance > 0 ? total / allowance : Number.POSITIVE_INFINITY
  if (fill > 1.05) return 'above'
  if (fill >= 0.95) return 'at'
  if (fill >= 0.8) return 'near'
  return 'room'
}

/** How full a developer's bar is, from 0 to 1. */
export function getWorkloadFill(row: Pick<PlanRow, 'allowance' | 'load' | 'headStart' | 'reserve'>): number {
  const total = getWorkloadTotal(row)
  if (total <= 0) return 0
  if (!row.allowance) return 1
  return Math.min(1, total / row.allowance)
}

// ─── Filling the commitment ──────────────────────────────────────────────────

/** Estimated bugs no sprint holds yet: in the backlog, or left behind in an ended sprint. */
export function getFillCandidates(bugs: readonly RankedBacklogBug[], targetPath: string): RankedBacklogBug[] {
  const target = targetPath.toLowerCase()
  return bugs.filter((bug) => bug.effort !== undefined && Number.isFinite(bug.effort) && bug.effort > 0
    && (bug.sprint.kind === 'backlog' || bug.sprint.kind === 'past')
    && (bug.iterationPath ?? '').toLowerCase() !== target)
}

export type FillOwner = { kind: 'balance' } | { kind: 'keep' } | { kind: 'member'; member: TeamMember }

export type FillStatus = 'picked' | 'skipped' | 'too-big' | 'no-fit'

export type FillRow = {
  bug: RankedBacklogBug
  effort: number
  status: FillStatus
  owner?: TeamMember
}

export type FillPlan = {
  /** Candidates in value order through the last one picked or skipped. */
  rows: FillRow[]
  picks: FillRow[]
  used: number
  left: number
}

/**
 * Picks bugs in value order while they fit the remaining commitment and, unless keeping assignments, some developer's
 * remaining share. Balancing keeps a bug with its assignee when they have room, else gives it to whoever has the most
 * room relative to their share.
 */
export function suggestCommitmentFill(
  candidates: readonly RankedBacklogBug[],
  plan: Pick<SprintPlan, 'gap' | 'rows' | 'excluded'>,
  owner: FillOwner,
  skipped: ReadonlySet<number>,
  memberFor: MemberLookup,
): FillPlan {
  const room = new Map(plan.rows.flatMap((row) => row.allowance === null ? [] : [[row.member, Math.max(0, row.allowance - getWorkloadTotal(row))] as const]))
  const allowance = new Map(plan.rows.map((row) => [row.member, row.allowance ?? 0]))
  let left = Math.max(0, plan.gap)
  const rows: FillRow[] = []
  for (const bug of candidates) {
    const assignee = memberFor(bug.assignedTo)
    if (owner.kind === 'keep' && assignee && plan.excluded.has(assignee)) continue
    const effort = bug.effort ?? 0
    if (skipped.has(bug.id)) {
      rows.push({ bug, effort, status: 'skipped' })
      continue
    }
    if (effort > left) {
      rows.push({ bug, effort, status: 'too-big' })
      continue
    }
    const fits = (member: TeamMember) => (room.get(member) ?? 0) >= effort
    let chosen: TeamMember | undefined
    if (owner.kind === 'member') {
      chosen = fits(owner.member) ? owner.member : undefined
    } else if (owner.kind === 'balance') {
      chosen = assignee && room.has(assignee) && fits(assignee)
        ? assignee
        : [...room.keys()].filter(fits).sort((a, b) =>
          (room.get(b)! / (allowance.get(b) || 1)) - (room.get(a)! / (allowance.get(a) || 1)) || room.get(b)! - room.get(a)!)[0]
    }
    if (owner.kind !== 'keep' && !chosen) {
      rows.push({ bug, effort, status: 'no-fit' })
      continue
    }
    left -= effort
    if (chosen) room.set(chosen, room.get(chosen)! - effort)
    rows.push({ bug, effort, status: 'picked', ...(chosen ? { owner: chosen } : {}) })
  }
  const lastShown = rows.findLastIndex((row) => row.status === 'picked' || row.status === 'skipped')
  const picks = rows.filter((row) => row.status === 'picked')
  return { rows: rows.slice(0, lastShown + 1), picks, used: Math.max(0, plan.gap) - left, left }
}

// ─── Sprint signals ──────────────────────────────────────────────────────────

export type SprintSignal = {
  sprint: RetrospectiveSprint
  completed: number
  velocity: number
  velocityAdded: number
  unestimatedCompleted: number
  added: number
  addedEffort: number
  unestimatedAdded: number
  carried: number
  carriedEffort: number
  unestimatedCarried: number
  movedOut: number
  /** Carried-over items QA finished before the next sprint. */
  weekendDone: number
  commitment: SprintCommitment
}

export function getSprintSignal(retrospective: SprintRetrospective): SprintSignal {
  const totals = summarizeRetrospective(retrospective.items)
  return {
    sprint: retrospective.sprint,
    completed: totals.completed,
    velocity: totals.velocity,
    velocityAdded: totals.velocityAdded,
    unestimatedCompleted: totals.unestimatedCompleted,
    added: totals.added,
    addedEffort: totals.addedEffort,
    unestimatedAdded: totals.unestimatedAdded,
    carried: totals.carriedOver,
    carriedEffort: totals.carriedOverEffort,
    unestimatedCarried: totals.unestimatedCarriedOver,
    movedOut: totals.movedOut,
    weekendDone: totals.weekendDone,
    commitment: measureCommitment(retrospective.items),
  }
}

export type BaselineSummary = {
  /** Oldest first. */
  sprints: SprintSignal[]
  medianVelocity: number | null
  meanVelocity: number | null
  medianAdded: number | null
  medianCarried: number | null
  medianMovedOut: number | null
  commitmentRate: number | null
  /** The median share of delivered effort that came from work added mid-sprint. */
  addedShare: number | null
}

export function summarizeBaseline(signals: readonly SprintSignal[]): BaselineSummary {
  const sprints = [...signals].sort((a, b) => a.sprint.startDate.localeCompare(b.sprint.startDate))
  const velocities = sprints.map((signal) => signal.velocity)
  return {
    sprints,
    medianVelocity: median(velocities),
    meanVelocity: velocities.length ? velocities.reduce((sum, value) => sum + value, 0) / velocities.length : null,
    medianAdded: median(sprints.map((signal) => signal.added)),
    medianCarried: median(sprints.map((signal) => signal.carried)),
    medianMovedOut: median(sprints.map((signal) => signal.movedOut)),
    commitmentRate: getCommitmentRate(sprints.map((signal) => signal.commitment)),
    addedShare: median(sprints.flatMap((signal) => signal.velocity > 0 ? signal.velocityAdded / signal.velocity : [])),
  }
}

/**
 * What the sprint suggests for planning. `stretched`: additions and carry-over both ran above the baseline medians, so
 * some work was likely too big while others looked for more. `underfilled`: more of the delivered effort than usual
 * came from additions while carry-over stayed typical, so the kickoff plan may have been light.
 */
export type SprintPattern = 'stretched' | 'underfilled' | 'typical'

export function getSprintPattern(signal: SprintSignal, summary: BaselineSummary): SprintPattern {
  const { medianAdded, medianCarried, addedShare } = summary
  if (medianAdded === null || medianCarried === null) return 'typical'
  if (signal.added > medianAdded && signal.carried > medianCarried) return 'stretched'
  const share = signal.velocity > 0 ? signal.velocityAdded / signal.velocity : 0
  if (addedShare !== null && share > addedShare && share >= 0.3 && signal.carried <= medianCarried) return 'underfilled'
  return 'typical'
}
