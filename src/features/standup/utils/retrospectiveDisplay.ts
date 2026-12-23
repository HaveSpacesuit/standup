import { normalizeQuickFilterText } from './boardFilters'
import { startOfLocalDay } from './dateOnly'
import { getSprintSnapshotTimes, type RetrospectiveItem, type RetrospectiveOutcome, type SprintRetrospective } from './sprintRetrospective'

export const RETROSPECTIVE_OUTCOME_LABELS: Record<RetrospectiveOutcome, string> = {
  completed: 'Completed',
  'carried-over': 'Carried over',
  'moved-out': 'Moved out',
  'already-done': 'Already done',
  'between-sprints': 'Finished between sprints',
}

/** Shown in muted text in place of an assignee. */
export const RETROSPECTIVE_UNASSIGNED_LABEL = 'Unassigned'

export const formatRetrospectiveEffort = (value: number) => Number.isInteger(value) ? String(value) : value.toFixed(1)

/** "Mar 3", from a "YYYY-MM-DD..." sprint date (read as a local day) or a timestamp. */
export const formatRetrospectiveDay = (value: string | number) => new Date(typeof value === 'number' ? value : `${value.slice(0, 10)}T00:00:00`)
  .toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

export type ScopeChange = { day: number; kind: 'added' | 'moved-out' }

export function scopeChangeDay(item: RetrospectiveItem, kind: ScopeChange['kind']): number | undefined {
  const at = kind === 'added' ? item.addedAt : item.outcome === 'moved-out' ? item.exitedAt : undefined
  return at === undefined ? undefined : startOfLocalDay(at)
}

/** Show every weekday, plus weekends with activity. Friday carry-over isn't a scope removal. */
export function getDailyScopeChanges({ sprint, items }: SprintRetrospective) {
  const days = new Map(getSprintSnapshotTimes(sprint).slice(0, -1).map((day) => [day, { day, added: 0, 'moved-out': 0 }]))
  for (const item of items) {
    for (const kind of ['added', 'moved-out'] as const) {
      const day = scopeChangeDay(item, kind)
      const counts = day === undefined ? undefined : days.get(day)
      if (counts) counts[kind] += 1
    }
  }
  return [...days.values()].filter((counts) => counts.added || counts['moved-out'] || ![0, 6].includes(new Date(counts.day).getDay()))
}

/** "Planned", or "Added Mar 3" with the day an added item joined. */
export function describeRetrospectiveScope(item: RetrospectiveItem): string {
  return item.planned ? 'Planned' : `Added${item.addedAt ? ` ${formatRetrospectiveDay(item.addedAt)}` : ''}`
}

/** The line under an item's outcome, such as "Done Mar 5", or null when there is nothing to add. */
export function describeRetrospectiveOutcome(item: RetrospectiveItem): string | null {
  if (item.outcome === 'completed' && item.completedAt) return `Done ${formatRetrospectiveDay(item.completedAt)}`
  if (item.outcome === 'between-sprints') return `Credited to ${item.creditedSprint ?? 'the previous sprint'}`
  if (item.weekendDoneAt !== undefined) return `Done ${formatRetrospectiveDay(item.weekendDoneAt)}, after close-out`
  if (item.movedOnLastDay) return `Moved to ${item.destination} on the last day`
  if (item.outcome === 'moved-out') return `${item.destination ?? 'Left the sprint'}${item.exitedAt ? `, ${formatRetrospectiveDay(item.exitedAt)}` : ''}`
  if (item.outcome === 'carried-over') return 'Open at sprint end'
  return null
}

/**
 * The text a Work items row shows: type and ID, title, scope, outcome and its detail, state, developer, and effort. The
 * quick filter searches exactly these, so it matches what is visible and never the "—" placeholders.
 */
export function getRetrospectiveVisibleText(item: RetrospectiveItem, developer?: string): string[] {
  return [
    `${item.workItemType} ${item.id}`,
    item.title,
    describeRetrospectiveScope(item),
    RETROSPECTIVE_OUTCOME_LABELS[item.outcome],
    describeRetrospectiveOutcome(item) ?? '',
    item.state,
    developer ?? RETROSPECTIVE_UNASSIGNED_LABEL,
    item.effort === undefined ? '' : formatRetrospectiveEffort(item.effort),
  ]
}

/** Keeps the items whose visible text contains the quick filter text, in order. Returns `items` itself when none is left out. */
export function filterRetrospectiveItems(
  items: RetrospectiveItem[],
  quickFilterInput: string,
  developerOf: (item: RetrospectiveItem) => string | undefined = (item) => item.assignedTo,
): RetrospectiveItem[] {
  const filterText = normalizeQuickFilterText(quickFilterInput)
  if (!filterText) return items
  const matches = items.filter((item) => getRetrospectiveVisibleText(item, developerOf(item)).some((text) => text.toLowerCase().includes(filterText)))
  return matches.length === items.length ? items : matches
}
