import type { TeamProfile } from '../../../appSettings'

const PINNED_QUERIES_KEY = 'standup:pinned-queries'
const PROJECT_PINNED_QUERIES_KEY = 'standup:saved-queries'
const QUERY_VISIT_KEY = 'standup:saved-query-visit'
const UNREADABLE_PINS = 'Pinned query preferences are unreadable. Back up browser storage before changing them.'

export const SAVED_QUERY_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const QUERY_OPTIONS_KEY = 'standup:saved-query-options'

type StoredPins = { org: string; project: string; ids: string[] }
type StoredVisit = {
  day: string
  lastSeen: number
  baselineAt: number | null
  baselineIds: number[] | null
  seenIds: number[]
}

export type QueryVisit = { baselineAt: number | null; baselineIds: number[] | null; newIds: number[] }
export type SavedQueryOptions = {
  hiddenColumns: string[]
  columnOrder: string[]
  waitingTags: string[]
  quietThresholdDays: number
}

export const DEFAULT_SAVED_QUERY_OPTIONS: SavedQueryOptions = {
  hiddenColumns: [],
  columnOrder: [],
  waitingTags: [],
  quietThresholdDays: 7,
}

const scope = (orgName: string, projectName: string) => [orgName.trim().toLowerCase(), projectName.trim().toLowerCase()]
const dayKey = (time: number) => {
  const date = new Date(time)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function pinnedQueriesStorageKey(teamId: string): string {
  return `${PINNED_QUERIES_KEY}:${teamId}`
}

const uniqueIds = (ids: readonly unknown[]) =>
  [...new Set(ids.filter((id): id is string => typeof id === 'string' && Boolean(id.trim())))]

function readTeamPins(teamId: string): string[] | null {
  const raw = localStorage.getItem(pinnedQueriesStorageKey(teamId))
  if (raw === null) return null
  try {
    const stored: unknown = JSON.parse(raw)
    if (!Array.isArray(stored)) throw new Error()
    return uniqueIds(stored)
  } catch {
    throw new Error(UNREADABLE_PINS)
  }
}

/** A team without its own list still shows the pins earlier builds kept per organization and project. */
export function loadPinnedQueryIds(team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName'>): string[] {
  const teamPins = readTeamPins(team.id)
  if (teamPins) return teamPins
  const raw = localStorage.getItem(PROJECT_PINNED_QUERIES_KEY)
  if (!raw) return []
  try {
    const stored: unknown = JSON.parse(raw)
    if (!Array.isArray(stored)) throw new Error()
    const [org, project] = scope(team.orgName, team.projectName)
    const match = stored.find((entry): entry is StoredPins =>
      Boolean(entry && typeof entry === 'object')
      && (entry as StoredPins).org === org
      && (entry as StoredPins).project === project
      && Array.isArray((entry as StoredPins).ids))
    return match ? uniqueIds(match.ids) : []
  } catch {
    throw new Error(UNREADABLE_PINS)
  }
}

export function savePinnedQueryIds(teamId: string, ids: readonly string[]): void {
  readTeamPins(teamId)
  localStorage.setItem(pinnedQueriesStorageKey(teamId), JSON.stringify([...new Set(ids)]))
}

export function savedQueryOptionsKey(orgName: string, projectName: string, queryId: string): string {
  return `${QUERY_OPTIONS_KEY}:${encodeURIComponent(scope(orgName, projectName).join(':'))}:${encodeURIComponent(queryId.toLowerCase())}`
}

export function loadSavedQueryOptions(orgName: string, projectName: string, queryId: string): SavedQueryOptions {
  const raw = localStorage.getItem(savedQueryOptionsKey(orgName, projectName, queryId))
  if (!raw) return { ...DEFAULT_SAVED_QUERY_OPTIONS }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') throw new Error()
    const value = parsed as Record<string, unknown>
    if (!Array.isArray(value.hiddenColumns) || value.hiddenColumns.some((entry) => typeof entry !== 'string')
      || !Array.isArray(value.columnOrder) || value.columnOrder.some((entry) => typeof entry !== 'string')
      || !Array.isArray(value.waitingTags) || value.waitingTags.some((entry) => typeof entry !== 'string')
      || !Number.isSafeInteger(value.quietThresholdDays) || (value.quietThresholdDays as number) < 1
      || (value.quietThresholdDays as number) > 365) throw new Error()
    return {
      hiddenColumns: [...new Set(value.hiddenColumns as string[])],
      columnOrder: [...new Set(value.columnOrder as string[])],
      waitingTags: [...new Set((value.waitingTags as string[]).map((tag) => tag.trim()).filter(Boolean))],
      quietThresholdDays: value.quietThresholdDays as number,
    }
  } catch {
    throw new Error('Saved query options are unreadable. Back up browser storage before changing them.')
  }
}

export function saveSavedQueryOptions(
  orgName: string,
  projectName: string,
  queryId: string,
  options: SavedQueryOptions,
): void {
  localStorage.setItem(savedQueryOptionsKey(orgName, projectName, queryId), JSON.stringify(options))
}

export function queryVisitStorageKey(orgName: string, projectName: string, queryId: string): string {
  return `${QUERY_VISIT_KEY}:${encodeURIComponent(scope(orgName, projectName).join(':'))}:${encodeURIComponent(queryId.toLowerCase())}`
}

function readVisit(key: string): StoredVisit | null {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') throw new Error()
    const value = parsed as Record<string, unknown>
    if (typeof value.day !== 'string' || typeof value.lastSeen !== 'number'
      || (value.baselineAt !== null && typeof value.baselineAt !== 'number')
      || (value.baselineIds !== null && (!Array.isArray(value.baselineIds) || value.baselineIds.some((id) => !Number.isSafeInteger(id))))
      || !Array.isArray(value.seenIds) || value.seenIds.some((id) => !Number.isSafeInteger(id))) throw new Error()
    return value as StoredVisit
  } catch {
    throw new Error('Daily saved-query history is unreadable. Back up browser storage before changing it.')
  }
}

/** Keeps the previous day's ID set as the baseline, so cases entering the query later the same day remain New. */
export function recordSavedQueryVisit(
  orgName: string,
  projectName: string,
  queryId: string,
  resultIds: readonly number[],
  now = Date.now(),
): QueryVisit {
  const key = queryVisitStorageKey(orgName, projectName, queryId)
  const stored = readVisit(key)
  const day = dayKey(now)
  const sameDay = stored?.day === day
  const ids = [...new Set(resultIds)]
  const baselineIds = sameDay ? stored.baselineIds : stored?.seenIds ?? ids
  const baselineAt = sameDay ? stored.baselineAt : stored?.lastSeen ?? now
  const seenIds = sameDay ? [...new Set([...(stored?.seenIds ?? []), ...ids])] : ids
  localStorage.setItem(key, JSON.stringify({ day, lastSeen: now, baselineAt, baselineIds, seenIds } satisfies StoredVisit))
  const baseline = baselineIds ? new Set(baselineIds) : null
  return { baselineAt, baselineIds, newIds: baseline ? ids.filter((id) => !baseline.has(id)) : [] }
}

export function markSavedQuerySeen(
  orgName: string,
  projectName: string,
  queryId: string,
  resultIds: readonly number[],
  now = Date.now(),
): void {
  const ids = [...new Set(resultIds)]
  localStorage.setItem(queryVisitStorageKey(orgName, projectName, queryId), JSON.stringify({
    day: dayKey(now), lastSeen: now, baselineAt: now, baselineIds: ids, seenIds: ids,
  } satisfies StoredVisit))
}
