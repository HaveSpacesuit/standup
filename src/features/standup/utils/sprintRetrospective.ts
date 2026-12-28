import { parseAssignedTo, toIdentityKeys, type IdentityRef } from '../../../ado/identity'
import { EFFORT_FIELD_NAMES, parseEffort } from '../../../ado/workItemsApi'
import { resolveUpdateTimestamp } from '../../../ado/workItemHistoryTimeline'
import type { WorkItemUpdate } from '../../../ado/types'
import type { ProjectWorkItemState } from '../../../ado/workItemTypesApi'
import { parseDateOnly, startOfLocalDay } from './dateOnly'

export type RetrospectiveSprint = {
  name: string
  /** Full iteration path, matching System.IterationPath. */
  path: string
  /** "YYYY-MM-DD..." first and last days of the sprint. */
  startDate: string
  finishDate: string
}

export type RetrospectiveScope = {
  areaPath: string
  /** Work item types the team tracks; empty means every type. */
  workItemTypes: readonly string[]
  /** Each type's states, keyed by lower-cased type name. */
  statesByType: Record<string, ProjectWorkItemState[]>
  /**
   * The sprint right after this one; an item moved there on the last day counts as carried over. With its start date,
   * carried-over work finished before it started is marked as finished between sprints.
   */
  nextSprint?: (Pick<RetrospectiveSprint, 'name' | 'path'> & { startDate?: string }) | null
  /** The sprint before this one, for recognizing work carried in and finished before kickoff. */
  previousSprint?: Pick<RetrospectiveSprint, 'name' | 'path' | 'finishDate'> | null
  /** States that hand work to QA. Assignments after the last hand-off are QA's, not development's. */
  testingStates?: readonly string[]
}

/** `between-sprints`: planned, but already Done at kickoff because it finished after the previous sprint's close-out. */
export type RetrospectiveOutcome = 'completed' | 'carried-over' | 'moved-out' | 'already-done' | 'between-sprints'

export type ForecastFields = { state: string; tags: string; effort?: number }

export type RetrospectiveItem = {
  id: number
  title: string
  workItemType: string
  /** State at close, or when the item left the sprint. */
  state: string
  assignedTo?: string
  /** In the sprint at kickoff; otherwise it was added during the sprint. */
  planned: boolean
  /** When an added item first joined the sprint. */
  addedAt?: number
  outcome: RetrospectiveOutcome
  /** When the item last became Done during the sprint. */
  completedAt?: number
  /** When the item left the sprint, for items that did. */
  exitedAt?: number
  /** Where an item that left the sprint went. */
  destination?: string
  /** Left on the last day for the next sprint, so it counts as carried over. */
  movedOnLastDay?: boolean
  /** Effort at kickoff, for planned items. */
  plannedEffort?: number
  /** Effort at completion, exit, or close. */
  effort?: number
  /** A carried-over item that became Done after close-out and before the next sprint started. */
  weekendDoneAt?: number
  /** For `between-sprints` items, the sprint whose close-out the item just missed. */
  creditedSprint?: string
  /** Who held the item until it was handed off for testing, ordered by when each last held it. */
  assignmentTrail: IdentityRef[]
  /** The assignee when the item was credited: when it was done, left the sprint, or the sprint closed. */
  finalAssignee?: IdentityRef
  /** When the item was last handed off for testing before it was credited, if it was still with QA or done. */
  handedOffAt?: number
  /** Only the fields visible at each point in the sprint; null while outside it. */
  forecastHistory: { at: number; value: ForecastFields | null }[]
  /** Was this work still open in the following sprint at its kickoff? */
  openAtNextKickoff?: boolean
}

export type SprintRetrospective = {
  sprint: RetrospectiveSprint
  kickoffAt: number
  closeAt: number
  items: RetrospectiveItem[]
  /** Items whose history could not be read, so they are left out. */
  unreadItemIds: number[]
}

export type SprintRetrospectiveTotals = {
  planned: number
  plannedEffort: number
  added: number
  /** Last in-sprint estimates for all additions, including work later carried over or moved out. */
  addedEffort: number
  unestimatedAdded: number
  completed: number
  completedPlanned: number
  completedAdded: number
  /** Completed effort: the sprint's velocity. */
  velocity: number
  velocityPlanned: number
  velocityAdded: number
  /** Completed items without an effort estimate. */
  unestimatedCompleted: number
  movedOut: number
  carriedOver: number
  carriedOverEffort: number
  unestimatedCarriedOver: number
  /** Carried-over items finished after close-out and before the next sprint started. */
  weekendDone: number
  alreadyDone: number
  betweenSprints: number
}

type Fields = Record<string, unknown>
type Snapshot = { at: number; fields: Fields }

/** Kickoff is the first sprint day's local midnight; close is the midnight after its last day. */
export function getSprintWindow(sprint: Pick<RetrospectiveSprint, 'startDate' | 'finishDate'>): { kickoffAt: number; closeAt: number } | null {
  const start = parseDateOnly(sprint.startDate)
  const finish = parseDateOnly(sprint.finishDate)
  if (!start || !finish || finish < start) return null
  const close = new Date(finish)
  close.setDate(close.getDate() + 1)
  return { kickoffAt: start.getTime(), closeAt: close.getTime() }
}

/** Each local midnight from kickoff to close; querying membership at each catches items that came and went. */
export function getSprintSnapshotTimes(sprint: Pick<RetrospectiveSprint, 'startDate' | 'finishDate'>): number[] {
  const window = getSprintWindow(sprint)
  if (!window) return []
  const times: number[] = []
  for (const day = new Date(window.kickoffAt); day.getTime() <= window.closeAt; day.setDate(day.getDate() + 1)) {
    times.push(day.getTime())
  }
  return times
}

/** The item's fields after each revision, oldest first. Revisions without a usable timestamp are skipped. */
export function buildFieldTimeline(updates: readonly WorkItemUpdate[]): Snapshot[] {
  const snapshots: Snapshot[] = []
  let fields: Fields = {}
  for (const update of updates) {
    if (!update.fields) continue
    const timestamp = resolveUpdateTimestamp(update)
    const at = timestamp ? Date.parse(timestamp) : Number.NaN
    if (Number.isNaN(at)) continue
    fields = { ...fields }
    for (const [name, change] of Object.entries(update.fields)) {
      if ('newValue' in change) fields[name] = change.newValue
      else delete fields[name]
    }
    snapshots.push({ at, fields })
  }
  return snapshots
}

const text = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const lower = (value: unknown) => text(value).toLowerCase()
const normalizeState = (value: unknown) => lower(value).replace(/\s+/g, ' ')
const lastSegment = (path: string) => path.split('\\').filter(Boolean).at(-1) ?? path

function identityName(value: unknown): string | undefined {
  if (value && typeof value === 'object' && 'displayName' in value) {
    return text((value as { displayName?: unknown }).displayName) || undefined
  }
  const raw = text(value)
  return raw ? raw.replace(/\s*<[^>]*>$/, '') || undefined : undefined
}

function effortOf(fields: Fields | undefined): number | undefined {
  if (!fields) return undefined
  for (const name of EFFORT_FIELD_NAMES) {
    const effort = parseEffort(fields[name])
    if (effort !== undefined) return effort
  }
  return undefined
}

function fieldsAt(timeline: readonly Snapshot[], at: number): Fields | undefined {
  let found: Fields | undefined
  for (const snapshot of timeline) {
    if (snapshot.at >= at) break
    found = snapshot.fields
  }
  return found
}

/** Classifies one work item's part in the sprint from its history, or null if it was never in the sprint. */
export function classifyRetrospectiveItem(
  id: number,
  updates: readonly WorkItemUpdate[],
  sprint: RetrospectiveSprint,
  scope: RetrospectiveScope,
): RetrospectiveItem | null {
  const window = getSprintWindow(sprint)
  if (!window) return null
  const { kickoffAt, closeAt } = window
  const sprintPath = sprint.path.toLowerCase()
  const area = scope.areaPath.toLowerCase()
  const types = new Set(scope.workItemTypes.map((type) => type.toLowerCase()))

  const categoryOf = (fields: Fields) => lower(scope.statesByType[lower(fields['System.WorkItemType'])]
    ?.find((state) => state.name.toLowerCase() === lower(fields['System.State']))?.category)
  const inArea = (fields: Fields) => {
    const itemArea = lower(fields['System.AreaPath'])
    return itemArea === area || itemArea.startsWith(`${area}\\`)
  }
  const inScope = (fields: Fields | undefined, path = sprintPath): fields is Fields => fields !== undefined
    && lower(fields['System.IterationPath']) === path
    && inArea(fields)
    && (types.size === 0 || types.has(lower(fields['System.WorkItemType'])))
    && categoryOf(fields) !== 'removed'
  const isDone = (fields: Fields) => categoryOf(fields) === 'completed'

  const timeline = buildFieldTimeline(updates)
  const atKickoff = fieldsAt(timeline, kickoffAt)
  const planned = inScope(atKickoff)
  const forecastHistory: RetrospectiveItem['forecastHistory'] = []
  const record = (at: number, fields: Fields | undefined) => {
    const value = fields ? { state: text(fields['System.State']), tags: text(fields['System.Tags']), effort: effortOf(fields) } : null
    const last = forecastHistory.at(-1)?.value
    if (last?.state !== value?.state || last?.tags !== value?.tags || last?.effort !== value?.effort) forecastHistory.push({ at, value })
  }
  if (planned) record(kickoffAt, atKickoff)
  let wasIn = planned
  let addedAt: number | undefined
  let exitedAt: number | undefined
  let exitFields: Fields | undefined
  let lastInFields = planned ? atKickoff : undefined

  for (const snapshot of timeline) {
    if (snapshot.at < kickoffAt) continue
    if (snapshot.at >= closeAt) break
    const isIn = inScope(snapshot.fields)
    if (isIn || wasIn) record(snapshot.at, isIn ? snapshot.fields : undefined)
    if (isIn && !wasIn && !planned && addedAt === undefined) addedAt = snapshot.at
    if (!isIn && wasIn) {
      exitedAt = snapshot.at
      exitFields = snapshot.fields
    }
    if (isIn) lastInFields = snapshot.fields
    wasIn = isIn
  }

  if (!planned && addedAt === undefined) return null

  /** When the Done streak that `at` falls in began, or undefined if the item isn't Done just before `at`. */
  const doneStreakStart = (at: number) => {
    let since: number | undefined
    for (const snapshot of timeline) {
      if (snapshot.at >= at) break
      if (!isDone(snapshot.fields)) since = undefined
      else if (since === undefined) since = snapshot.at
    }
    return since
  }

  // When the item last became Done before the sprint closed, in any sprint: work finished early in the next sprint and
  // pulled back at close-out was still done during this one.
  const doneSince = doneStreakStart(closeAt)
  const completedAt = doneSince !== undefined && doneSince >= kickoffAt ? doneSince : undefined

  // Close-out happens on the last afternoon; QA can still finish carried-over work before the next sprint starts.
  const nextKickoffAt = scope.nextSprint?.startDate ? parseDateOnly(scope.nextSprint.startDate)?.getTime() : undefined
  const nextPath = scope.nextSprint?.path.toLowerCase()
  const atNextKickoff = nextKickoffAt === undefined ? undefined : fieldsAt(timeline, nextKickoffAt)
  const weekendDoneAfter = (start: number) => {
    if (nextKickoffAt === undefined || nextKickoffAt <= start) return undefined
    if (!atNextKickoff || !inArea(atNextKickoff)) return undefined
    const since = doneStreakStart(nextKickoffAt)
    return since !== undefined && since >= start ? since : undefined
  }
  const doneAtKickoffSince = planned ? doneStreakStart(kickoffAt) : undefined
  const missedCloseout = () => {
    if (!scope.previousSprint || doneAtKickoffSince === undefined) return false
    const lastDay = parseDateOnly(scope.previousSprint.finishDate)
    if (!lastDay || doneAtKickoffSince < lastDay.getTime()) return false
    const previousPath = scope.previousSprint.path.toLowerCase()
    const lastInPrevious = timeline.findLastIndex(({ at, fields }) => at < kickoffAt && lower(fields['System.IterationPath']) === previousPath)
    if (lastInPrevious < 0) return false
    const transfer = timeline[lastInPrevious + 1]
    if (!transfer || transfer.at < lastDay.getTime() || !inScope(transfer.fields)) return false
    // A Friday finish before the transfer was already in the previous sprint's velocity.
    const closeAt = lastDay.setDate(lastDay.getDate() + 1)
    return doneAtKickoffSince >= closeAt || doneAtKickoffSince > transfer.at
  }
  const betweenSprints = missedCloseout()

  const testingStates = new Set((scope.testingStates ?? []).map(normalizeState).filter(Boolean))
  /** Who held the item until it was credited at `creditAt`, stopping at a hand-off to QA that wasn't sent back. */
  const credit = (creditAt: number) => {
    let handedOffAt: number | undefined
    let wasTesting = false
    for (const snapshot of timeline) {
      if (snapshot.at > creditAt) break
      const testing = testingStates.has(normalizeState(snapshot.fields['System.State']))
      if (testing && !wasTesting) handedOffAt = snapshot.at
      else if (!testing && !isDone(snapshot.fields)) handedOffAt = undefined
      wasTesting = testing
    }
    const assignmentTrail: IdentityRef[] = []
    for (const snapshot of timeline) {
      if (snapshot.at > creditAt || (handedOffAt !== undefined && snapshot.at >= handedOffAt)) break
      const assignee = parseAssignedTo(snapshot.fields['System.AssignedTo'])
      const keys = toIdentityKeys(assignee)
      if (!assignee || !keys.length) continue
      const last = assignmentTrail.at(-1)
      if (last && toIdentityKeys(last).some((key) => keys.includes(key))) continue
      const earlier = assignmentTrail.findIndex((entry) => toIdentityKeys(entry).some((key) => keys.includes(key)))
      if (earlier >= 0) assignmentTrail.splice(earlier, 1)
      assignmentTrail.push(assignee)
    }
    const finalAssignee = parseAssignedTo(fieldsAt(timeline, creditAt + 1)?.['System.AssignedTo'])
    return {
      assignmentTrail,
      ...(finalAssignee ? { finalAssignee } : {}),
      ...(handedOffAt !== undefined ? { handedOffAt } : {}),
    }
  }

  const atClose = fieldsAt(timeline, closeAt)
  const latest = timeline.at(-1)?.fields ?? {}
  const shown = (inScope(atClose) ? atClose : exitFields) ?? latest
  const base = {
    id,
    forecastHistory,
    ...(nextPath && nextKickoffAt !== undefined && nextKickoffAt >= closeAt
      ? { openAtNextKickoff: inScope(atNextKickoff, nextPath) && !isDone(atNextKickoff) } : {}),
    title: text(latest['System.Title']) || `Work item ${id}`,
    workItemType: text(shown['System.WorkItemType']) || text(latest['System.WorkItemType']),
    state: text(shown['System.State']),
    assignedTo: identityName(shown['System.AssignedTo']),
    planned,
    ...(addedAt !== undefined ? { addedAt } : {}),
    ...(planned ? { plannedEffort: effortOf(atKickoff) } : {}),
  }
  const between = () => ({
    ...base,
    outcome: 'between-sprints' as const,
    creditedSprint: scope.previousSprint!.name,
    effort: effortOf(atKickoff),
    ...credit(doneAtKickoffSince!),
  })

  if (inScope(atClose)) {
    const effort = effortOf(atClose)
    if (isDone(atClose)) {
      if (completedAt !== undefined) return { ...base, outcome: 'completed', completedAt, effort, ...credit(completedAt) }
      return betweenSprints
        ? between()
        : { ...base, outcome: 'already-done', effort, ...credit(doneSince ?? kickoffAt) }
    }
    const weekendDoneAt = weekendDoneAfter(closeAt)
    return {
      ...base,
      outcome: 'carried-over',
      effort,
      ...(weekendDoneAt !== undefined ? { weekendDoneAt } : {}),
      ...credit(weekendDoneAt ?? closeAt),
    }
  }

  // Finished over the weekend and then moved back to the sprint it just missed: still not part of this sprint's work.
  if (betweenSprints) return between()

  const exit = exitFields ?? atClose ?? latest
  const destinationPath = text(exit['System.IterationPath'])
  const destination = categoryOf(exit) === 'removed'
    ? `Removed (${text(exit['System.State'])})`
    : lower(destinationPath) !== sprintPath
      ? lastSegment(destinationPath)
      : !inArea(exit)
        ? `Area ${lastSegment(text(exit['System.AreaPath']))}`
        : `Type ${text(exit['System.WorkItemType'])}`
  const movedOnLastDay = exitedAt !== undefined
    && exitedAt >= startOfLocalDay(closeAt - 1)
    && nextPath !== undefined
    && lower(destinationPath) === nextPath
    && inArea(exit)
    && categoryOf(exit) !== 'removed'
    && !isDone(exit)
  const effort = effortOf(lastInFields)

  if (movedOnLastDay && exitedAt !== undefined) {
    const weekendDoneAt = weekendDoneAfter(exitedAt)
    return {
      ...base,
      outcome: 'carried-over',
      exitedAt,
      destination,
      movedOnLastDay: true,
      effort,
      ...(weekendDoneAt !== undefined ? { weekendDoneAt } : {}),
      ...credit(weekendDoneAt ?? exitedAt),
    }
  }
  return { ...base, outcome: 'moved-out', exitedAt, destination, effort, ...credit(exitedAt ?? closeAt) }
}

export function summarizeRetrospective(items: readonly RetrospectiveItem[]): SprintRetrospectiveTotals {
  const totals: SprintRetrospectiveTotals = {
    planned: 0, plannedEffort: 0, added: 0, addedEffort: 0, unestimatedAdded: 0,
    completed: 0, completedPlanned: 0, completedAdded: 0,
    velocity: 0, velocityPlanned: 0, velocityAdded: 0, unestimatedCompleted: 0,
    movedOut: 0, carriedOver: 0, carriedOverEffort: 0, unestimatedCarriedOver: 0,
    weekendDone: 0, alreadyDone: 0, betweenSprints: 0,
  }
  for (const item of items) {
    const effort = item.effort ?? 0
    if (item.planned) {
      totals.planned += 1
      totals.plannedEffort += item.plannedEffort ?? 0
    } else {
      totals.added += 1
      totals.addedEffort += effort
      if (item.effort === undefined) totals.unestimatedAdded += 1
    }
    if (item.outcome === 'completed') {
      totals.completed += 1
      totals.velocity += effort
      if (item.planned) {
        totals.completedPlanned += 1
        totals.velocityPlanned += effort
      } else {
        totals.completedAdded += 1
        totals.velocityAdded += effort
      }
      if (item.effort === undefined) totals.unestimatedCompleted += 1
    } else if (item.outcome === 'moved-out') {
      totals.movedOut += 1
    } else if (item.outcome === 'carried-over') {
      totals.carriedOver += 1
      totals.carriedOverEffort += effort
      if (item.effort === undefined) totals.unestimatedCarriedOver += 1
      if (item.weekendDoneAt !== undefined) totals.weekendDone += 1
    } else if (item.outcome === 'between-sprints') {
      totals.betweenSprints += 1
    } else {
      totals.alreadyDone += 1
    }
  }
  return totals
}

/** Finished sprints with dates, newest first. The current sprint and the dateless backlog are left out. */
export function getClosedSprints<T extends { name: string; path: string; timeFrame: string; startDate?: string; finishDate?: string }>(
  iterations: readonly T[],
): (T & RetrospectiveSprint)[] {
  return iterations
    .filter((iteration): iteration is T & RetrospectiveSprint => iteration.timeFrame === 'past'
      && Boolean(iteration.startDate && iteration.finishDate && getSprintWindow(iteration as T & RetrospectiveSprint)))
    .sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''))
}

/** The sprint that starts next after `sprint`, from all of the team's dated iterations. */
export function getNextSprint<T extends { name: string; path: string; startDate?: string }>(
  iterations: readonly T[],
  sprint: Pick<RetrospectiveSprint, 'path' | 'startDate'>,
): T | null {
  return iterations
    .filter((iteration) => iteration.startDate && iteration.startDate > sprint.startDate && iteration.path.toLowerCase() !== sprint.path.toLowerCase())
    .sort((a, b) => (a.startDate ?? '').localeCompare(b.startDate ?? ''))[0] ?? null
}

/** The dated sprint that started last before `sprint`. */
export function getPreviousSprint<T extends { name: string; path: string; startDate?: string; finishDate?: string }>(
  iterations: readonly T[],
  sprint: Pick<RetrospectiveSprint, 'path' | 'startDate'>,
): (T & { finishDate: string }) | null {
  return iterations
    .filter((iteration): iteration is T & { finishDate: string } => Boolean(iteration.startDate && iteration.finishDate)
      && iteration.startDate! < sprint.startDate && iteration.path.toLowerCase() !== sprint.path.toLowerCase())
    .sort((a, b) => (b.startDate ?? '').localeCompare(a.startDate ?? ''))[0] ?? null
}
