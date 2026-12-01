import type { TeamProfile } from '../appSettings'
import { SAVED_QUERY_ID_PATTERN as queryIdPattern } from '../features/standup/utils/savedQueries'
import type { AdoRequestClient } from './httpClient'
import { mapWithConcurrency } from './concurrency'
import { fetchWorkItemLinkTargets, getLinkTargetId } from './workItemLinksApi'
import { chunkArray, fetchWorkItemSummariesByIds, WORK_ITEM_BATCH_LIMIT } from './workItemsApi'
import type { WorkItemSummary } from './types'

type QueryKind = 'flat' | 'tree' | 'oneHop' | 'folder'

type RawSavedQuery = {
  id?: unknown
  name?: unknown
  path?: unknown
  isFolder?: unknown
  isPublic?: unknown
  queryType?: unknown
  wiql?: unknown
  columns?: unknown
  sortColumns?: unknown
}

type RawQuerySearchResult = { value?: RawSavedQuery[]; hasMore?: unknown }
type RawQueryResult = {
  queryType?: unknown
  columns?: unknown
  sortColumns?: unknown
  workItems?: Array<{ id?: unknown }>
}

export const SAVED_QUERY_SEARCH_LIMIT = 50

export type SavedQueryColumn = { name: string; referenceName: string }
export type SavedQuerySummary = {
  id: string
  name: string
  path: string
  queryType: QueryKind
  isMine: boolean
}
export type SavedQuerySearchResult = { queries: SavedQuerySummary[]; hasMore: boolean }
export type SavedQueryNames = { names: Record<string, string>; error: string | null }
export type SavedQueryWorkItem = WorkItemSummary & {
  queryFields: Record<string, unknown>
  queryLinks?: SavedQueryWorkItemLink[]
}
export type SavedQueryWorkItemLink = {
  id: number
  title?: string
  workItemType?: string
  state?: string
  relation: string
}
export type SavedQueryResults = {
  query: SavedQuerySummary
  columns: SavedQueryColumn[]
  sortColumns: Array<{ field: string; descending: boolean }>
  items: SavedQueryWorkItem[]
  totalIds: number
}

const isString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0
const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const queryKind = (value: unknown): QueryKind =>
  value === 'tree' || value === 'oneHop' || value === 'folder' ? value : 'flat'

function parseColumns(value: unknown): SavedQueryColumn[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const column = asObject(entry)
    if (!isString(column.referenceName)) return []
    return [{ name: isString(column.name) ? column.name : column.referenceName, referenceName: column.referenceName }]
  })
}

function parseQuery(raw: RawSavedQuery): SavedQuerySummary | null {
  if (!isString(raw.id) || !isString(raw.name)) return null
  const path = isString(raw.path) ? raw.path : ''
  const folder = raw.isFolder === true
  return {
    id: raw.id,
    name: raw.name,
    path,
    queryType: folder ? 'folder' : queryKind(raw.queryType),
    isMine: typeof raw.isPublic === 'boolean' ? !raw.isPublic : /^[\\/]?My Queries(?:[\\/]|$)/i.test(path),
  }
}

function parseWorkItemIds(value: unknown): number[] {
  if (!Array.isArray(value)) throw new Error('Azure DevOps returned an invalid saved-query result. Refresh to retry.')
  const ids = value.map((entry) => (entry as { id?: unknown } | null)?.id)
  if (ids.some((id) => !Number.isSafeInteger(id) || (id as number) <= 0)) {
    throw new Error('Azure DevOps returned an invalid saved-query work-item ID. Refresh to retry.')
  }
  return [...new Set(ids as number[])]
}

function parseSortColumns(value: unknown): Array<{ field: string; descending: boolean }> {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    const sort = asObject(entry)
    return isString(sort.field) ? [{ field: sort.field, descending: sort.descending === true }] : []
  })
}

function normalizeSearch(search: string): string {
  return search.trim().replace(/[\r\n]/g, ' ')
}

/**
 * Searches saved query names in every folder of the project. ADO rejects folder listings deeper than `$depth=2`, so
 * walking the tree cannot reach nested queries; `$expand=all` is what makes ADO report each query's type.
 */
export async function searchSavedQueries(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  search: string,
  signal?: AbortSignal,
): Promise<SavedQuerySearchResult> {
  const filter = normalizeSearch(search)
  if (!filter) return { queries: [], hasMore: false }
  const response = await client.request<RawQuerySearchResult>({
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/wit/queries`,
    params: { '$filter': filter, '$top': SAVED_QUERY_SEARCH_LIMIT, '$expand': 'all' },
    signal,
  })
  const queries = (response.value ?? []).flatMap((raw) => {
    const parsed = parseQuery(raw)
    return parsed && parsed.queryType !== 'folder' ? [parsed] : []
  })
  return { queries, hasMore: response.hasMore === true }
}

/** Names of pinned queries, read by ID so a deleted or inaccessible query falls back to its ID without hiding the rest. */
export async function fetchSavedQueryNames(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<SavedQueryNames> {
  let error: string | null = null
  const entries = await mapWithConcurrency([...new Set(ids)], 4, async (id) => {
    try {
      return [[id, (await fetchSavedQuery(client, team, id, signal)).name] as const]
    } catch (cause) {
      if (signal?.aborted) throw cause
      error ??= cause instanceof Error ? cause.message : 'Pinned query names could not be loaded.'
      return []
    }
  })
  return { names: Object.fromEntries(entries.flat()), error }
}

export async function fetchSavedQuery(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  id: string,
  signal?: AbortSignal,
): Promise<SavedQuerySummary> {
  if (!queryIdPattern.test(id)) throw new Error('Enter a valid Azure DevOps query ID or link.')
  const raw = await client.request<RawSavedQuery>({
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/wit/queries/${encodeURIComponent(id)}`,
    params: { '$expand': 'wiql' },
    signal,
  })
  const parsed = parseQuery(raw)
  if (!parsed) throw new Error('Azure DevOps did not return a saved query for that ID.')
  return parsed
}

export async function fetchSavedQueryResults(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  id: string,
  signal?: AbortSignal,
): Promise<SavedQueryResults> {
  const [query, result] = await Promise.all([
    fetchSavedQuery(client, team, id, signal),
    client.request<RawQueryResult>({
      orgName: team.orgName,
      path: `/${encodeURIComponent(team.projectName)}/_apis/wit/wiql/${encodeURIComponent(id)}`,
      params: { '$top': 20_001 },
      signal,
    }),
  ])
  const resultKind = queryKind(result.queryType)
  if (query.queryType !== 'flat' || resultKind !== 'flat') {
    throw new Error('Only flat-list queries can be shown here. Tree and direct-link query results are not supported yet.')
  }
  const ids = parseWorkItemIds(result.workItems)
  if (ids.length > 20_000) throw new Error('This query returned more than 20,000 work items. Narrow it in Azure DevOps and refresh.')
  const columns = parseColumns(result.columns)
  const fields = [...new Set(columns.map((column) => column.referenceName).filter((field) => field !== 'System.Id'))]
  const batches = await mapWithConcurrency(chunkArray(ids, WORK_ITEM_BATCH_LIMIT), 4, (idsChunk) =>
    fetchWorkItemSummariesByIds<SavedQueryWorkItem>(client, team, idsChunk, signal, {
      includePullRequests: false,
      extraFields: fields,
      extend: (summary, raw): SavedQueryWorkItem => ({
        ...summary,
        queryFields: Object.fromEntries(fields.map((field) => [field, (raw.fields as Record<string, unknown> | undefined)?.[field]])),
      }),
    }))
  const items = batches.flat()
  const byId = new Map(items.map((item) => [item.id, item]))
  return {
    query: { ...query, queryType: resultKind },
    columns,
    sortColumns: parseSortColumns(result.sortColumns),
    items: ids.flatMap((workItemId) => {
      const item = byId.get(workItemId)
      return item ? [item] : []
    }),
    totalIds: ids.length,
  }
}

type RelationBatch = { value?: Array<{ id?: unknown; relations?: Array<{ rel?: unknown; url?: unknown }> }> }

/** Reads links separately from the work-item fields because ADO's batch-fields endpoint cannot expand relations. */
export async function fetchSavedQueryLinks(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName'>,
  ids: readonly number[],
  signal?: AbortSignal,
): Promise<Record<number, SavedQueryWorkItemLink[]>> {
  const chunks = chunkArray([...new Set(ids)], WORK_ITEM_BATCH_LIMIT)
  const batches = await mapWithConcurrency(chunks, 4, (idsChunk) =>
    client.request<RelationBatch>({
      orgName: team.orgName,
      path: '/_apis/wit/workitems',
      params: { ids: idsChunk.join(','), '$expand': 'Relations' },
      signal,
    }))
  const linkRows = batches.flatMap((response) => response.value ?? []).flatMap((item) => {
    if (!Number.isSafeInteger(item.id)) return []
    return (item.relations ?? []).flatMap((relation) => {
      const id = getLinkTargetId(relation.url)
      if (!id || !isString(relation.rel)) return []
      return [{ sourceId: item.id as number, id, relation: relation.rel }]
    })
  })
  const targets = await fetchWorkItemLinkTargets(client, team.orgName, [...new Set(linkRows.map((link) => link.id))])
  const targetById = new Map(targets.map((target) => [target.id, target]))
  const links: Record<number, SavedQueryWorkItemLink[]> = {}
  for (const row of linkRows) {
    const target = targetById.get(row.id)
    if (!target) continue
    ;(links[row.sourceId] ??= []).push({ ...target, relation: row.relation })
  }
  return links
}

export function parseSavedQueryReference(input: string, team: Pick<TeamProfile, 'orgName' | 'projectName'>): string {
  const value = input.trim()
  if (queryIdPattern.test(value)) return value
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('Paste a query link from Azure DevOps or enter its query ID.')
  }
  if (!['dev.azure.com', 'visualstudio.com'].some((host) => url.hostname.toLowerCase() === host || url.hostname.toLowerCase().endsWith(`.${host}`))) {
    throw new Error('Paste a query link from Azure DevOps.')
  }
  const segments = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  const id = segments.find((segment) => queryIdPattern.test(segment))
  if (!id) throw new Error('That link does not include a saved query ID.')
  const organization = url.hostname.endsWith('.visualstudio.com') ? url.hostname.split('.')[0] : segments[0]
  const project = url.hostname.endsWith('.visualstudio.com') ? segments[0] : segments[1]
  if (organization?.toLowerCase() !== team.orgName.toLowerCase() || project?.toLowerCase() !== team.projectName.toLowerCase()) {
    throw new Error(`That query link is not in ${team.orgName}/${team.projectName}.`)
  }
  return id
}

