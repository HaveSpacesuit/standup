import type { CardChangeDetail } from '../hooks/useAdoHistoryHighlights'
import type { AssignmentRow, AssignmentsViewer } from './myAssignments'

const HOUR_MS = 60 * 60 * 1000

/** Time away that ends a visit; coming back after this long, the baseline moves up to when the viewer was last here. */
export const ASSIGNMENT_VISIT_GAP_MS = 4 * HOUR_MS

/** With no earlier visit, the changes of the last day count, so the first look has something to show. */
export const FIRST_VISIT_LOOKBACK_MS = 24 * HOUR_MS

/** The moment "what changed" is measured from, and when the viewer was last on the page. */
export type AssignmentVisit = {
  baselineAt: string
  lastActiveAt: string
}

function isTimestamp(value: unknown): value is string {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value))
}

/** A saved visit, or null when there is none or it isn't one. */
export function parseAssignmentVisit(raw: string | null): AssignmentVisit | null {
  if (!raw) {
    return null
  }

  try {
    const value: unknown = JSON.parse(raw)
    const { baselineAt, lastActiveAt } = (value ?? {}) as Partial<Record<keyof AssignmentVisit, unknown>>
    return isTimestamp(baselineAt) && isTimestamp(lastActiveAt) ? { baselineAt, lastActiveAt } : null
  } catch {
    return null
  }
}

export function serializeAssignmentVisit(visit: AssignmentVisit): string {
  return JSON.stringify(visit)
}

/**
 * The visit a page load or return to the tab starts. Within a few hours of the last activity it is the same visit, so
 * reloads and trips to other pages keep what is still unseen; after longer away, whatever happened since the viewer was
 * last here is new.
 */
export function startAssignmentVisit(stored: AssignmentVisit | null, now: number): AssignmentVisit {
  const lastActiveAt = new Date(now).toISOString()
  if (!stored) {
    return { baselineAt: new Date(now - FIRST_VISIT_LOOKBACK_MS).toISOString(), lastActiveAt }
  }

  const away = now - Date.parse(stored.lastActiveAt)
  return { baselineAt: away >= ASSIGNMENT_VISIT_GAP_MS ? stored.lastActiveAt : stored.baselineAt, lastActiveAt }
}

/** The visit after "Mark all seen": nothing before now counts as new. */
export function markAssignmentsSeen(now: number): AssignmentVisit {
  const at = new Date(now).toISOString()
  return { baselineAt: at, lastActiveAt: at }
}

export type AssignmentChange = {
  reason: string
  changedAt: string
}

/**
 * The rows whose latest tracked change came after `baselineAt` and was not the viewer's own. Only the latest change of an
 * item is known, so an earlier change by someone else is hidden when the viewer changed the item after it.
 */
export function getAssignmentChanges(
  rows: readonly AssignmentRow[],
  detailsByItemId: Readonly<Record<number, CardChangeDetail>>,
  viewer: AssignmentsViewer,
  baselineAt: string,
): Map<number, AssignmentChange> {
  const changes = new Map<number, AssignmentChange>()
  const since = Date.parse(baselineAt)
  if (Number.isNaN(since)) {
    return changes
  }

  for (const { item } of rows) {
    const detail = detailsByItemId[item.id]
    if (!detail?.reason || !detail.changedAt || !(Date.parse(detail.changedAt) > since)) {
      continue
    }

    if (detail.changedBy && viewer.keys.has(detail.changedBy.toLowerCase())) {
      continue
    }

    changes.set(item.id, { reason: detail.reason, changedAt: detail.changedAt })
  }

  return changes
}

function startOfDay(value: Date): number {
  return new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime()
}

/** When changes are counted from, as a phrase after "since": "today 9:05 AM", "yesterday 5:12 PM", "Tuesday 4:40 PM". */
export function formatSince(baselineAt: string, now: number): string {
  const at = new Date(baselineAt)
  if (Number.isNaN(at.getTime())) {
    return ''
  }

  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  const days = Math.round((startOfDay(new Date(now)) - startOfDay(at)) / (24 * HOUR_MS))
  if (days <= 0) {
    return `today ${time}`
  }
  if (days === 1) {
    return `yesterday ${time}`
  }
  if (days < 7) {
    return `${at.toLocaleDateString([], { weekday: 'long' })} ${time}`
  }

  return `${at.toLocaleDateString([], { month: 'short', day: 'numeric' })} ${time}`
}
