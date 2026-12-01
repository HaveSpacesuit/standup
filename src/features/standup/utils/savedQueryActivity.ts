const DAY_MS = 86_400_000

export function daysSinceActivity(value: string | undefined, now = Date.now()): number | null {
  if (!value) return null
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? Math.max(0, Math.floor((now - timestamp) / DAY_MS)) : null
}

export function isActivityWithinDays(value: string | undefined, days: number, now = Date.now()): boolean {
  if (!Number.isSafeInteger(days) || days < 1) return false
  const age = daysSinceActivity(value, now)
  return age !== null && age < days
}

/** The item's tags that are waiting tags, compared case-insensitively, in the item's own spelling. */
export function getWaitingTagMatches(tags: readonly string[] | undefined, waitingTags: readonly string[]): string[] {
  if (!tags?.length || !waitingTags.length) return []
  const wanted = new Set(waitingTags.map((tag) => tag.toLowerCase()))
  return tags.filter((tag) => wanted.has(tag.toLowerCase()))
}

/**
 * Whether the item has gone `thresholdDays` or more without a change. Like the Triage age flag, an item waiting on
 * someone else is never quiet.
 */
export function isQuietActivity(changedAt: string | undefined, thresholdDays: number, waiting: boolean, now = Date.now()): boolean {
  if (waiting) return false
  const days = daysSinceActivity(changedAt, now)
  return days !== null && days >= thresholdDays
}
