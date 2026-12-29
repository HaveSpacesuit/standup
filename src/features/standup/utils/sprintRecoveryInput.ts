import type { IdentityRef } from '../../../ado/identity'
import type { ResolvedWorkItemAssignee, SprintDaysOff, TeamIterationOption, TeamMember, WorkItemSummary } from '../../../ado/types'
import type { TagRule } from '../../../ado/workItemStatus'
import { getCardAttentionSignals } from '../components/boardAttention'
import type { CardChangeDetail } from '../hooks/useAdoHistoryHighlights'
import { getAssignmentMemberRows } from './assignmentMembers'
import { getVisibleBoardRows, type BoardRowVisibilityOptions } from './boardRowVisibility'
import { formatDateKey, parseDateOnly } from './dateOnly'
import { getQuickAssignGroups } from './quickAssign'
import {
  countIdleWorkingDays,
  planRecovery,
  type LoadLabel,
  type RecoveryItem,
  type RecoveryMember,
  type RecoveryPlan,
} from './sprintRecovery'
import { createSprintAvailability } from './sprintAvailability'
import { getSprintProgress } from './sprintDates'

const NO_DAYS_OFF: SprintDaysOff = { teamDays: [], members: [] }
const WEEKDAY_FORMAT = new Intl.DateTimeFormat(undefined, { weekday: 'short' })

export type RecoveryLane = {
  key: string
  identity: IdentityRef
}

/** What a lane head shows about its developer. */
export type SprintRecoveryLane = {
  key: string
  /** Null when there's nothing neutral to say, such as someone out today. */
  label: LoadLabel | null
  /** "Out today", "Out Thu–Fri", "Out next Wed–Thu": an absence starting within seven calendar days. */
  daysOff: string | null
}

export type SprintRecovery = {
  plan: RecoveryPlan
  /** The sprint's work items as the planner sees them, by id. */
  items: ReadonlyMap<number, RecoveryItem>
  /** Unassigned items that are ready to start, in the order they would be handed out. */
  pool: readonly RecoveryItem[]
  lanes: ReadonlyMap<string, SprintRecoveryLane>
  /** The cards behind `items`, for what the planner doesn't need: titles, types, iteration paths. */
  cards: ReadonlyMap<number, WorkItemSummary>
  /** Each lane's developer, for writing an assignment back. */
  identities: ReadonlyMap<string, IdentityRef>
}

function isWeekday(day: Date): boolean {
  return day.getDay() !== 0 && day.getDay() !== 6
}

function nextWorkingDay(day: Date): Date {
  const next = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)
  while (!isWeekday(next)) {
    next.setDate(next.getDate() + 1)
  }
  return next
}

function workingDaysLeft(today: Date, finish: Date, off: ReadonlySet<string>): number {
  let count = 0
  for (const day = new Date(today.getFullYear(), today.getMonth(), today.getDate()); day <= finish; day.setDate(day.getDate() + 1)) {
    if (isWeekday(day) && !off.has(formatDateKey(day))) {
      count++
    }
  }
  return count
}

/** Names the first stretch off within seven calendar days, keeping its full extent through sprint end. */
export function describeMemberDaysOff(daysOff: readonly string[], today: Date, finish: Date): string | null {
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const latestStart = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 7)
  const upcoming = [...new Set(daysOff)]
    .map(parseDateOnly)
    .filter((day): day is Date => day !== null && isWeekday(day) && day >= start && day <= finish)
    .sort((a, b) => a.getTime() - b.getTime())
  if (upcoming.length === 0 || upcoming[0] > latestStart) {
    return null
  }

  const run = [upcoming[0]]
  while (upcoming[run.length] && formatDateKey(upcoming[run.length]) === formatDateKey(nextWorkingDay(run[run.length - 1]))) {
    run.push(upcoming[run.length])
  }
  const first = run[0]
  const last = run[run.length - 1]
  if (formatDateKey(first) === formatDateKey(start)) {
    return run.length > 1 ? `Out through ${WEEKDAY_FORMAT.format(last)}` : 'Out today'
  }
  const nextMonday = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 8 - (start.getDay() || 7))
  const prefix = first >= nextMonday ? 'Out next' : 'Out'
  return run.length > 1 ? `${prefix} ${WEEKDAY_FORMAT.format(first)}–${WEEKDAY_FORMAT.format(last)}` : `${prefix} ${WEEKDAY_FORMAT.format(first)}`
}

type PlanningLanesArgs = {
  members: readonly TeamMember[]
  /** Every card on the board, not narrowed by the quick filter or member filter, so a lane's label doesn't change with them. */
  items: readonly WorkItemSummary[]
  workItemAssignees: Record<number, ResolvedWorkItemAssignee>
  changeHighlightsByItemId: Record<number, string>
  visibility: BoardRowVisibilityOptions
}

/** The developers the board shows lanes for, which are the only ones suggestions can name. */
export function getPlanningLanes({ members, items, workItemAssignees, changeHighlightsByItemId, visibility }: PlanningLanesArgs): RecoveryLane[] {
  const rows = getAssignmentMemberRows([...members])
  const cardsByCell: Record<string, WorkItemSummary[]> = {}
  for (const item of items) {
    const assignee = workItemAssignees[item.id]
    if (assignee?.kind === 'team-member') {
      const cell = `${assignee.label.toLowerCase()}:${item.status}`
      ;(cardsByCell[cell] ??= []).push(item)
    }
  }
  return getVisibleBoardRows(rows, cardsByCell, changeHighlightsByItemId, visibility).map((row) => ({ key: row.key, identity: row.memberIdentity }))
}

type SprintRecoveryArgs = {
  /** Every card on the board; the sprint's work items are picked out. */
  items: readonly WorkItemSummary[]
  lanes: readonly RecoveryLane[]
  workItemAssignees: Record<number, ResolvedWorkItemAssignee>
  changeDetailsByItemId?: Record<number, CardChangeDetail>
  sprint: { name: string; startDate?: string; finishDate?: string } | null
  teamIterations: readonly TeamIterationOption[]
  tagRules: TagRule[]
  /** From the sprint's capacity page; leave out when it couldn't be read, so every working day counts. */
  daysOff?: SprintDaysOff
  today: Date
}

/** Plans the current sprint's recovery; null outside an active sprint or without lanes. */
export function getSprintRecovery({
  items,
  lanes,
  workItemAssignees,
  changeDetailsByItemId,
  sprint,
  teamIterations,
  tagRules,
  daysOff = NO_DAYS_OFF,
  today,
}: SprintRecoveryArgs): SprintRecovery | null {
  const progress = getSprintProgress(sprint?.startDate, sprint?.finishDate, today)
  const finish = parseDateOnly(sprint?.finishDate)
  if (!sprint || progress.status !== 'active' || !finish || lanes.length === 0) {
    return null
  }

  const laneKeys = new Set(lanes.map((lane) => lane.key))
  const availability = createSprintAvailability(daysOff, lanes.map((lane) => lane.identity))
  const todayKey = formatDateKey(today)
  const members: RecoveryMember[] = []
  const laneInfo = new Map<string, SprintRecoveryLane>()
  const daysOffByLane = new Map<string, string | null>()
  const teamDays = new Set(daysOff.teamDays)
  for (const lane of lanes) {
    const off = new Set(availability.daysOffFor(lane.identity))
    members.push({
      key: lane.key,
      name: lane.identity.displayName ?? lane.key,
      daysLeft: workingDaysLeft(today, finish, off),
      outToday: isWeekday(today) && off.has(todayKey),
    })
    // A day the whole team is off is on the forecast, so it doesn't tag every lane.
    daysOffByLane.set(lane.key, describeMemberDaysOff([...off].filter((day) => !teamDays.has(day)), today, finish))
  }

  const sprintItems = items.filter((item) => item.kind !== 'pull-request' && item.sprintName === sprint.name)
  const handOutRanks = new Map(
    getQuickAssignGroups(sprintItems, teamIterations, tagRules)
      .flatMap((group) => group.items)
      .map((item, index) => [item.id, index] as const),
  )
  const recoveryItems = new Map<number, RecoveryItem>()
  for (const item of sprintItems) {
    const assignee = workItemAssignees[item.id]
    const ownerKey = assignee?.kind === 'team-member' ? assignee.label.toLowerCase() : null
    const signals = getCardAttentionSignals({ item })
    recoveryItems.set(item.id, {
      id: item.id,
      status: item.status,
      effort: item.effort ?? null,
      priority: item.priority ?? null,
      owner: ownerKey !== null && laneKeys.has(ownerKey) ? ownerKey : null,
      handOutRank: handOutRanks.get(item.id) ?? null,
      idleWorkingDays: countIdleWorkingDays(changeDetailsByItemId?.[item.id]?.idleDays ?? 0, today),
      pullRequest: signals.has('ready') ? 'ready' : signals.has('failing') ? 'failing' : signals.has('approval') ? 'needs-review' : null,
    })
  }

  const plan = planRecovery({
    items: [...recoveryItems.values()],
    members,
    daysLeft: workingDaysLeft(today, finish, new Set(daysOff.teamDays)),
  })
  for (const lane of lanes) {
    laneInfo.set(lane.key, { key: lane.key, label: plan.loads.get(lane.key)?.label ?? null, daysOff: daysOffByLane.get(lane.key) ?? null })
  }

  return {
    plan,
    items: recoveryItems,
    pool: [...recoveryItems.values()]
      .filter((item) => item.handOutRank !== null && item.owner === null)
      .sort((a, b) => (a.handOutRank ?? 0) - (b.handOutRank ?? 0)),
    lanes: laneInfo,
    cards: new Map(sprintItems.map((item) => [item.id, item])),
    identities: new Map(lanes.map((lane) => [lane.key, lane.identity])),
  }
}
