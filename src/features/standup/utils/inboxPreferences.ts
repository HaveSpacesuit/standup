/** The areas the Inbox can gather items from. The first two are on until the user turns them off. */
export const INBOX_SOURCE_IDS = ['my-prs', 'to-review', 'sprint', 'triage', 'queries', 'pipelines', 'tests'] as const
export type InboxSourceId = (typeof INBOX_SOURCE_IDS)[number]

export const DEFAULT_INBOX_SOURCES: readonly InboxSourceId[] = ['my-prs', 'to-review']

/** The Tests statuses Test alerts can list; "Usual" is never an alert. */
export const INBOX_TEST_ALERT_STATUSES = ['sharp', 'fewer', 'below', 'stale'] as const
export type InboxTestAlertStatus = (typeof INBOX_TEST_ALERT_STATUSES)[number]
/** Which of the statuses Test alerts lists. A pipeline with no recent run is often just a quiet one, so that one starts off. */
export type InboxTestAlertSelection = Readonly<Record<InboxTestAlertStatus, boolean>>

/** Sources that were folded into another one, with the one that replaced each. */
const RENAMED_SOURCES: ReadonlyMap<string, InboxSourceId> = new Map([['your-move', 'my-prs']])

export const INBOX_LAYOUTS = ['stacked', 'cards'] as const
export type InboxLayout = (typeof INBOX_LAYOUTS)[number]

export const INBOX_SECTION_SIZES = [3, 5, 10] as const
export type InboxSectionSize = (typeof INBOX_SECTION_SIZES)[number]

export type InboxPreferences = {
  enabled: Readonly<Record<InboxSourceId, boolean>>
  /** Every source, in the order the page lists its sections. */
  order: readonly InboxSourceId[]
  /** How many items a section lists before "Show all". */
  perSection: InboxSectionSize
  layout: InboxLayout
  /** Whether the "More sources" panel is offered while a source is off. */
  suggestMore: boolean
  introDismissed: boolean
  /** The Tests statuses that Test alerts lists. */
  testAlerts: InboxTestAlertSelection
}

export const INBOX_PREFERENCES_STORAGE_KEY = 'standup:inbox-preferences'
export const INBOX_HIDDEN_STORAGE_KEY = 'standup:inbox-hidden'

export const DEFAULT_INBOX_PREFERENCES: InboxPreferences = {
  enabled: Object.fromEntries(INBOX_SOURCE_IDS.map((id) => [id, DEFAULT_INBOX_SOURCES.includes(id)])) as Record<InboxSourceId, boolean>,
  order: INBOX_SOURCE_IDS,
  perSection: 5,
  layout: 'stacked',
  suggestMore: true,
  introDismissed: false,
  testAlerts: { sharp: true, fewer: true, below: true, stale: false },
}

const isSourceId = (value: unknown): value is InboxSourceId => INBOX_SOURCE_IDS.some((id) => id === value)

const currentSourceId = (value: unknown): InboxSourceId | null =>
  isSourceId(value) ? value : typeof value === 'string' ? RENAMED_SOURCES.get(value) ?? null : null

/**
 * The saved order with sources it lacks, such as ones added later, at the end, and anything unknown or repeated dropped.
 * A source that was folded into another takes the earlier of the two places.
 */
function parseOrder(value: unknown): readonly InboxSourceId[] {
  const saved = Array.isArray(value) ? value.map(currentSourceId).filter((id): id is InboxSourceId => id !== null) : []
  const order = [...new Set(saved)]
  return [...order, ...INBOX_SOURCE_IDS.filter((id) => !order.includes(id))]
}

/** Whether the user turned a source on; a source folded into this one counts when it was on. */
function parseEnabled(saved: Record<string, unknown>, id: InboxSourceId): boolean {
  const flags = [id, ...[...RENAMED_SOURCES].filter(([, current]) => current === id).map(([old]) => old)]
    .map((key) => saved[key])
    .filter((flag): flag is boolean => typeof flag === 'boolean')
  return flags.length > 0 ? flags.some(Boolean) : DEFAULT_INBOX_PREFERENCES.enabled[id]
}

/** The saved choice for each status; one that was not saved, such as for a status added later, takes its default. */
function parseTestAlerts(value: unknown): InboxTestAlertSelection {
  const saved = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return Object.fromEntries(INBOX_TEST_ALERT_STATUSES.map((status) => {
    const flag = saved[status]
    return [status, typeof flag === 'boolean' ? flag : DEFAULT_INBOX_PREFERENCES.testAlerts[status]]
  })) as InboxTestAlertSelection
}

function parsePreferences(value: unknown): InboxPreferences {
  if (!value || typeof value !== 'object') return DEFAULT_INBOX_PREFERENCES
  const fields = value as Record<string, unknown>
  const savedEnabled = fields.enabled && typeof fields.enabled === 'object' ? fields.enabled as Record<string, unknown> : {}
  const perSection = INBOX_SECTION_SIZES.find((size) => size === fields.perSection)
  return {
    enabled: Object.fromEntries(INBOX_SOURCE_IDS.map((id) => [id, parseEnabled(savedEnabled, id)])) as Record<InboxSourceId, boolean>,
    order: parseOrder(fields.order),
    perSection: perSection ?? DEFAULT_INBOX_PREFERENCES.perSection,
    layout: INBOX_LAYOUTS.find((layout) => layout === fields.layout) ?? DEFAULT_INBOX_PREFERENCES.layout,
    suggestMore: typeof fields.suggestMore === 'boolean' ? fields.suggestMore : DEFAULT_INBOX_PREFERENCES.suggestMore,
    introDismissed: fields.introDismissed === true,
    testAlerts: parseTestAlerts(fields.testAlerts),
  }
}

// What the Inbox shows is a convenience, so unavailable, full, or corrupt storage must never break the page.
export function loadInboxPreferences(): InboxPreferences {
  try {
    const stored = localStorage.getItem(INBOX_PREFERENCES_STORAGE_KEY)
    return stored === null ? DEFAULT_INBOX_PREFERENCES : parsePreferences(JSON.parse(stored))
  } catch {
    return DEFAULT_INBOX_PREFERENCES
  }
}

export function saveInboxPreferences(preferences: InboxPreferences): void {
  try {
    localStorage.setItem(INBOX_PREFERENCES_STORAGE_KEY, JSON.stringify(preferences))
  } catch {
    // The choice still applies until the page reloads; it just isn't remembered.
  }
}

export function setInboxSourceEnabled(preferences: InboxPreferences, id: InboxSourceId, enabled: boolean): InboxPreferences {
  return preferences.enabled[id] === enabled ? preferences : { ...preferences, enabled: { ...preferences.enabled, [id]: enabled } }
}

export function setInboxTestAlert(preferences: InboxPreferences, status: InboxTestAlertStatus, on: boolean): InboxPreferences {
  return preferences.testAlerts[status] === on ? preferences : { ...preferences, testAlerts: { ...preferences.testAlerts, [status]: on } }
}

/** Moves a source one place earlier (-1) or later (1) in the order. */
export function moveInboxSource(preferences: InboxPreferences, id: InboxSourceId, direction: -1 | 1): InboxPreferences {
  const from = preferences.order.indexOf(id)
  const to = from + direction
  if (from < 0 || to < 0 || to >= preferences.order.length) return preferences
  const order = [...preferences.order]
  order[from] = order[to]
  order[to] = id
  return { ...preferences, order }
}

/** The sources that read the team's Development board, which the app otherwise loads only for the pages that need it. */
const BOARD_SOURCES: readonly InboxSourceId[] = ['my-prs', 'sprint']

/** True while a source that needs the Development board is on; otherwise the Inbox leaves the board unloaded. */
export function inboxNeedsBoard(enabled: readonly InboxSourceId[]): boolean {
  return enabled.some((id) => BOARD_SOURCES.includes(id))
}

/** The sources that are on, in the order the page lists them. */
export function getEnabledInboxSources(preferences: InboxPreferences): InboxSourceId[] {
  return preferences.order.filter((id) => preferences.enabled[id])
}

/** An item the user put away. A dismissed item has no `until`; a snoozed one comes back at it. */
export type InboxHiddenEntry = {
  /** What the item said when it was put away; a dismissed item comes back when this changes. */
  signature: string
  savedAt: number
  until?: number
}
export type InboxHidden = Readonly<Record<string, InboxHiddenEntry>>

// A dismissal is forgotten after this long, so the saved list can't grow without bound.
const KEEP_DISMISSED_MS = 90 * 24 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

export function snoozeUntil(now: number, days: 1 | 7): number {
  const start = new Date(now)
  // "Until tomorrow" is the next local midnight, so a late-night snooze doesn't end within hours.
  start.setHours(24, 0, 0, 0)
  return start.getTime() + (days - 1) * DAY_MS
}

export function hideInboxItem(hidden: InboxHidden, key: string, signature: string, now: number, until?: number): InboxHidden {
  return { ...hidden, [key]: { signature, savedAt: now, ...(until === undefined ? {} : { until }) } }
}

export function restoreInboxItem(hidden: InboxHidden, key: string): InboxHidden {
  return key in hidden ? Object.fromEntries(Object.entries(hidden).filter(([hiddenKey]) => hiddenKey !== key)) : hidden
}

export function isInboxItemHidden(hidden: InboxHidden, key: string, signature: string, now: number): boolean {
  const entry = hidden[key]
  if (!entry) return false
  return entry.until === undefined ? entry.signature === signature : now < entry.until
}

/** Forgets snoozes that have ended and dismissals older than 90 days. */
export function pruneInboxHidden(hidden: InboxHidden, now: number): InboxHidden {
  const entries = Object.entries(hidden)
  const kept = entries.filter(([, entry]) => (entry.until === undefined ? now - entry.savedAt < KEEP_DISMISSED_MS : now < entry.until))
  return kept.length === entries.length ? hidden : Object.fromEntries(kept)
}

/** The key an item was put away under, in the source that holds it now. */
function currentHiddenKey(key: string): string {
  const [source, ...rest] = key.split(':')
  const renamed = RENAMED_SOURCES.get(source)
  return renamed ? [renamed, ...rest].join(':') : key
}

function parseHidden(value: unknown): InboxHidden {
  if (!value || typeof value !== 'object') return {}
  return Object.fromEntries(Object.entries(value).flatMap(([key, entry]) => {
    const fields = (entry ?? {}) as Record<string, unknown>
    if (typeof fields.signature !== 'string' || typeof fields.savedAt !== 'number') return []
    return [[currentHiddenKey(key), { signature: fields.signature, savedAt: fields.savedAt, ...(typeof fields.until === 'number' ? { until: fields.until } : {}) }]]
  }))
}

export function loadInboxHidden(now = Date.now()): InboxHidden {
  try {
    return pruneInboxHidden(parseHidden(JSON.parse(localStorage.getItem(INBOX_HIDDEN_STORAGE_KEY) ?? '{}')), now)
  } catch {
    return {}
  }
}

export function saveInboxHidden(hidden: InboxHidden): void {
  try {
    localStorage.setItem(INBOX_HIDDEN_STORAGE_KEY, JSON.stringify(hidden))
  } catch {
    // The item stays put away until the page reloads; it just isn't remembered.
  }
}
