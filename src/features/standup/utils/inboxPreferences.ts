/** The areas the Inbox can gather items from. The first two are on until the user turns them off. */
export const INBOX_SOURCE_IDS = ['my-prs', 'to-review', 'sprint', 'triage', 'queries', 'pipelines', 'tests'] as const
export type InboxSourceId = (typeof INBOX_SOURCE_IDS)[number]

/** Sources that read one team's data, so each team the Inbox lists can turn them on or off by itself. */
export const TEAM_INBOX_SOURCE_IDS = ['my-prs', 'to-review', 'sprint', 'triage', 'queries'] as const
export type TeamInboxSourceId = (typeof TEAM_INBOX_SOURCE_IDS)[number]
/** Sources that are set up outside any team, so they are listed once, after the teams. */
export const SHARED_INBOX_SOURCE_IDS = ['pipelines', 'tests'] as const
export type SharedInboxSourceId = (typeof SHARED_INBOX_SOURCE_IDS)[number]

export const isSharedInboxSource = (id: InboxSourceId): id is SharedInboxSourceId =>
  SHARED_INBOX_SOURCE_IDS.some((shared) => shared === id)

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

export type InboxTeamSourceChoices = Readonly<Partial<Record<TeamInboxSourceId, boolean>>>

export type InboxPreferences = {
  /** Whether each source is on. For a team source this is the choice of every team that has none of its own in `teamSources`. */
  enabled: Readonly<Record<InboxSourceId, boolean>>
  /** The team sources a team turned on or off for itself, by team id. */
  teamSources: Readonly<Record<string, InboxTeamSourceChoices>>
  /** The teams the Inbox lists, by team id. Null lists only the team selected on the other pages. */
  includedTeams: readonly string[] | null
  /** The teams whose sections are folded away, and so are not loaded, by team id. */
  collapsedTeams: readonly string[]
  /** Every source, in the order the page lists its sections; a team source and a shared one only move among their own kind. */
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
  teamSources: {},
  includedTeams: null,
  collapsedTeams: [],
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

const isTeamSourceId = (value: string): value is TeamInboxSourceId => TEAM_INBOX_SOURCE_IDS.some((id) => id === value)

/** The saved per-team choices, keeping only the team sources that were given a true or false. */
function parseTeamSources(value: unknown): Record<string, InboxTeamSourceChoices> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return Object.fromEntries(Object.entries(value).flatMap(([teamId, choices]) => {
    if (!choices || typeof choices !== 'object') return []
    const kept = Object.entries(choices).filter(([id, flag]) => isTeamSourceId(id) && typeof flag === 'boolean')
    return kept.length > 0 ? [[teamId, Object.fromEntries(kept)]] : []
  }))
}

function parseTeamIds(value: unknown): string[] {
  return Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string'))] : []
}

function parsePreferences(value: unknown): InboxPreferences {
  if (!value || typeof value !== 'object') return DEFAULT_INBOX_PREFERENCES
  const fields = value as Record<string, unknown>
  const savedEnabled = fields.enabled && typeof fields.enabled === 'object' ? fields.enabled as Record<string, unknown> : {}
  const perSection = INBOX_SECTION_SIZES.find((size) => size === fields.perSection)
  return {
    enabled: Object.fromEntries(INBOX_SOURCE_IDS.map((id) => [id, parseEnabled(savedEnabled, id)])) as Record<InboxSourceId, boolean>,
    teamSources: parseTeamSources(fields.teamSources),
    includedTeams: Array.isArray(fields.includedTeams) ? parseTeamIds(fields.includedTeams) : null,
    collapsedTeams: parseTeamIds(fields.collapsedTeams),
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

/** Whether a team lists a source: the team's own choice, else the one shared by every team without a choice. */
export function isTeamSourceOn(preferences: InboxPreferences, teamId: string, id: TeamInboxSourceId): boolean {
  return preferences.teamSources[teamId]?.[id] ?? preferences.enabled[id]
}

export function setInboxTeamSourceEnabled(preferences: InboxPreferences, teamId: string, id: TeamInboxSourceId, on: boolean): InboxPreferences {
  if (isTeamSourceOn(preferences, teamId, id) === on) return preferences
  return { ...preferences, teamSources: { ...preferences.teamSources, [teamId]: { ...preferences.teamSources[teamId], [id]: on } } }
}

/** Turns a source on where the Inbox lists it: for every team shown when it reads a team's data, otherwise once. */
export function turnOnInboxSource(preferences: InboxPreferences, id: InboxSourceId, teamIds: readonly string[]): InboxPreferences {
  if (isSharedInboxSource(id)) return setInboxSourceEnabled(preferences, id, true)
  return teamIds.reduce((next, teamId) => setInboxTeamSourceEnabled(next, teamId, id, true), preferences)
}

/**
 * The teams the Inbox lists, in the order of `teamIds`. Until the user picks teams that is the selected one, and a pick
 * that no longer names a team that exists falls back to it.
 */
export function getIncludedTeamIds(preferences: InboxPreferences, teamIds: readonly string[], selectedTeamId: string): string[] {
  const chosen = preferences.includedTeams
  const listed = chosen ? teamIds.filter((id) => chosen.includes(id)) : []
  if (listed.length > 0) return listed
  return teamIds.includes(selectedTeamId) ? [selectedTeamId] : teamIds.slice(0, 1)
}

/** Lists exactly these teams. The Inbox always lists at least one, so an empty pick changes nothing. */
export function setInboxIncludedTeams(preferences: InboxPreferences, teamIds: readonly string[], include: readonly string[]): InboxPreferences {
  const next = teamIds.filter((id) => include.includes(id))
  return next.length === 0 ? preferences : { ...preferences, includedTeams: next }
}

export function setInboxTeamCollapsed(preferences: InboxPreferences, teamId: string, collapsed: boolean): InboxPreferences {
  if (preferences.collapsedTeams.includes(teamId) === collapsed) return preferences
  return {
    ...preferences,
    collapsedTeams: collapsed ? [...preferences.collapsedTeams, teamId] : preferences.collapsedTeams.filter((id) => id !== teamId),
  }
}

export function setInboxTestAlert(preferences: InboxPreferences, status: InboxTestAlertStatus, on: boolean): InboxPreferences {
  return preferences.testAlerts[status] === on ? preferences : { ...preferences, testAlerts: { ...preferences.testAlerts, [status]: on } }
}

/** The place in the order a source swaps with when it moves, which is the next one of its own kind; -1 if there is none. */
function getMoveTarget(preferences: InboxPreferences, id: InboxSourceId, direction: -1 | 1): number {
  const from = preferences.order.indexOf(id)
  if (from < 0) return -1
  const shared = isSharedInboxSource(id)
  for (let to = from + direction; to >= 0 && to < preferences.order.length; to += direction) {
    if (isSharedInboxSource(preferences.order[to]) === shared) return to
  }
  return -1
}

export function canMoveInboxSource(preferences: InboxPreferences, id: InboxSourceId, direction: -1 | 1): boolean {
  return getMoveTarget(preferences, id, direction) >= 0
}

/** Moves a source one place earlier (-1) or later (1) among the sources of its kind: team sources, or shared ones. */
export function moveInboxSource(preferences: InboxPreferences, id: InboxSourceId, direction: -1 | 1): InboxPreferences {
  const to = getMoveTarget(preferences, id, direction)
  if (to < 0) return preferences
  const order = [...preferences.order]
  order[preferences.order.indexOf(id)] = order[to]
  order[to] = id
  return { ...preferences, order }
}

/** The sources that read a team's Development board, the costly part of loading a team. */
const BOARD_SOURCES: readonly InboxSourceId[] = ['my-prs', 'sprint']

/** True while a source that needs the Development board is on; otherwise the team's board is left unloaded. */
export function inboxNeedsBoard(enabled: readonly InboxSourceId[]): boolean {
  return enabled.some((id) => BOARD_SOURCES.includes(id))
}

/** The team sources a team lists, in the order the page shows them. */
export function getTeamInboxSources(preferences: InboxPreferences, teamId: string): TeamInboxSourceId[] {
  return preferences.order.filter((id): id is TeamInboxSourceId => !isSharedInboxSource(id) && isTeamSourceOn(preferences, teamId, id))
}

/** The shared sources that are on, in the order the page shows them. */
export function getSharedInboxSources(preferences: InboxPreferences): SharedInboxSourceId[] {
  return preferences.order.filter((id): id is SharedInboxSourceId => isSharedInboxSource(id) && preferences.enabled[id])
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
