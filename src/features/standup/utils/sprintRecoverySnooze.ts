import { formatDateKey, parseDateOnly } from './dateOnly'

/** How long the first snooze of an idea lasts, in working days. */
export const FIRST_SNOOZE_WORKING_DAYS = 2
/** How long a snooze lasts once the idea has been snoozed before: it came back and wasn't acted on. */
export const REPEAT_SNOOZE_WORKING_DAYS = 4
/** How long an idea rests after its PR review request was posted, so it isn't suggested again before the person can answer. */
export const MENTION_COOLDOWN_WORKING_DAYS = 2

const STORAGE_KEY_PREFIX = 'standup:sprint-recovery-snoozes'

export type SnoozeRecord = {
  /** The first day the idea may come back, as YYYY-MM-DD. */
  until: string
  /** How many times the idea has been snoozed, which an expired or dismissed record still counts. */
  count: number
  /** Why it rests, when it wasn't a plain snooze, such as who was mentioned. */
  note?: string
}

export type SnoozeMap = Readonly<Record<string, SnoozeRecord>>

export const NO_SNOOZES: SnoozeMap = Object.freeze({})

export function sprintSnoozeStorageKey(teamKey: string, sprintKey: string): string {
  return `${STORAGE_KEY_PREFIX}:${teamKey}:${sprintKey}`
}

/** The day that is this many working days after `from`, which a weekend never counts toward. */
export function addWorkingDays(from: Date, workingDays: number): Date {
  const day = new Date(from.getFullYear(), from.getMonth(), from.getDate())
  let remaining = workingDays
  while (remaining > 0) {
    day.setDate(day.getDate() + 1)
    if (day.getDay() !== 0 && day.getDay() !== 6) {
      remaining--
    }
  }
  return day
}

function restUntil(today: Date, workingDays: number, sprintFinish: string | undefined): string {
  const wanted = addWorkingDays(today, workingDays)
  const finish = parseDateOnly(sprintFinish)
  if (!finish) {
    return formatDateKey(wanted)
  }
  // Past the sprint's end nothing is left to suggest, so a rest never needs to reach beyond the day after.
  const lastUseful = new Date(finish.getFullYear(), finish.getMonth(), finish.getDate() + 1)
  return formatDateKey(wanted > lastUseful ? lastUseful : wanted)
}

/** Whether the idea is resting today. */
export function isSnoozed(snoozes: SnoozeMap, key: string, today: Date): boolean {
  const record = snoozes[key]
  return record !== undefined && formatDateKey(today) < record.until
}

/** How many working days a snooze would last now: longer once the idea has been snoozed before. */
export function getSnoozeWorkingDays(snoozes: SnoozeMap, key: string): number {
  return (snoozes[key]?.count ?? 0) > 0 ? REPEAT_SNOOZE_WORKING_DAYS : FIRST_SNOOZE_WORKING_DAYS
}

/** Rests the idea for a snooze's length. A snooze lasts only a few days; it never dismisses an idea for the whole sprint. */
export function snoozeIdea(snoozes: SnoozeMap, key: string, today: Date, sprintFinish?: string): SnoozeMap {
  const count = (snoozes[key]?.count ?? 0) + 1
  return { ...snoozes, [key]: { until: restUntil(today, getSnoozeWorkingDays(snoozes, key), sprintFinish), count } }
}

/** Rests the idea after its request went out; doing so isn't a snooze, so it doesn't make the next one longer. */
export function coolIdea(snoozes: SnoozeMap, key: string, today: Date, note: string, sprintFinish?: string): SnoozeMap {
  return {
    ...snoozes,
    [key]: { until: restUntil(today, MENTION_COOLDOWN_WORKING_DAYS, sprintFinish), count: snoozes[key]?.count ?? 0, note },
  }
}

/** Ends the rest now, keeping the count so the next snooze is still the longer one. */
export function bringBackIdea(snoozes: SnoozeMap, key: string, today: Date): SnoozeMap {
  const record = snoozes[key]
  if (!record) {
    return snoozes
  }
  return { ...snoozes, [key]: { until: formatDateKey(today), count: record.count } }
}

/** The ideas resting today, soonest to return first. */
export function getRestingIdeas(snoozes: SnoozeMap, today: Date): Array<{ key: string; record: SnoozeRecord }> {
  return Object.entries(snoozes)
    .filter(([key]) => isSnoozed(snoozes, key, today))
    .map(([key, record]) => ({ key, record }))
    .sort((left, right) => left.record.until.localeCompare(right.record.until) || left.key.localeCompare(right.key))
}

function readRecord(value: unknown): SnoozeRecord | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const { until, count, note } = value as Record<string, unknown>
  if (typeof until !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(until) || typeof count !== 'number' || !Number.isInteger(count) || count < 0) {
    return null
  }
  return typeof note === 'string' && note ? { until, count, note } : { until, count }
}

/** A sprint's saved snoozes; an unreadable or missing save is no snoozes. */
export function loadSprintSnoozes(teamKey: string, sprintKey: string): SnoozeMap {
  try {
    const stored = localStorage.getItem(sprintSnoozeStorageKey(teamKey, sprintKey))
    const parsed: unknown = stored ? JSON.parse(stored) : null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return NO_SNOOZES
    }
    const records = Object.entries(parsed).flatMap(([key, value]) => {
      const record = readRecord(value)
      return record ? [[key, record] as const] : []
    })
    return records.length > 0 ? Object.fromEntries(records) : NO_SNOOZES
  } catch {
    return NO_SNOOZES
  }
}

export function saveSprintSnoozes(teamKey: string, sprintKey: string, snoozes: SnoozeMap): void {
  try {
    localStorage.setItem(sprintSnoozeStorageKey(teamKey, sprintKey), JSON.stringify(snoozes))
  } catch {
    // The snooze still applies this session; it just isn't remembered.
  }
}
