import type { TeamProfile } from '../appSettings'
import { parseAssignedTo } from './identity'
import type { AdoRequestClient } from './httpClient'
import type { LinkedPullRequests, WorkItemPullRequestSummary, WorkItemSummary, PullRequestApiResponse } from './types'
import { resolvePullRequestApprovalCount, resolvePullRequestReviewState } from './pullRequestReview'
import { buildAttentionItemsWiql, buildDoneItemsEverAssignedToMeWiql, buildIterationMembershipWiql, buildIterationScopedWiql, buildQaBucketCandidatesWiql } from './wiql'
import type { ProjectWorkItemTypeInfo } from './workItemTypesApi'
import { attentionStateCategory, isOpenAttentionItem, matchingAttentionTags } from '../features/standup/utils/attentionTags'
import { fetchPullRequestPolicies, fetchProjectId } from './policyEvaluationChecksApi'
import { fetchPullRequestReadyForReviewAt } from './pullRequestReadyForReview'
import { getPullRequestIconUrl, parsePullRequestArtifactLink, type PullRequestArtifactRef } from './adoShared'
import resolveStatusFromStateAndTags from './workItemStatus'
import { fetchWorkItemIconMap } from './workItemIconsApi'
import { mapWithConcurrency } from './concurrency'
import {
  type WorkItemUpdatesResponse,
  type WorkItemUpdate,
} from '../features/standup/utils/qualityAssuranceBuckets'
import { DEFAULT_QA_LOOKBACK_DAYS, normalizeQaLookbackDays } from '../features/standup/utils/qaOptions'

const WORK_ITEM_TYPE_ICON_IDS: Record<string, string> = {
  bug: 'icon_insect',
  task: 'icon_clipboard',
  issue: 'icon_clipboard_issue',
  story: 'icon_book',
  'user story': 'icon_book',
  'product backlog item': 'icon_list',
  feature: 'icon_trophy',
  epic: 'icon_star',
}

function normalizeType(value: string): string {
  return value.trim().toLowerCase()
}

export function getIconIdForWorkItemType(typeValue?: string): string {
  if (!typeValue) {
    return 'icon_clipboard'
  }

  return WORK_ITEM_TYPE_ICON_IDS[normalizeType(typeValue)] ?? 'icon_clipboard'
}

type WiqlResponse = {
  workItems?: Array<{ id: number }>
}

type WorkItemsBatchResponse = {
  count: number
  value: WorkItemApiItem[]
}

export type WorkItemApiItem = {
  id?: number
  rev?: number
  fields?: {
    'System.AreaPath'?: unknown
    'System.Title'?: unknown
    'System.CreatedDate'?: unknown
    'System.ChangedDate'?: unknown
    'System.IterationPath'?: unknown
    'System.WorkItemType'?: unknown
    'System.AssignedTo'?: unknown
    'System.CreatedBy'?: unknown
    'System.State'?: unknown
    'System.Tags'?: unknown
    'Microsoft.VSTS.Common.Severity'?: unknown
    'Microsoft.VSTS.Common.Priority'?: unknown
    'Microsoft.VSTS.Scheduling.Effort'?: unknown
    'Microsoft.VSTS.Scheduling.StoryPoints'?: unknown
    'Microsoft.VSTS.Scheduling.Size'?: unknown
    'System.Parent'?: unknown
  } & Record<string, unknown>
  /** Only when the item is read with its relations expanded. */
  relations?: WorkItemRelation[]
}

type WorkItemRelation = {
  rel?: string
  url?: string
  attributes?: Record<string, unknown>
}

type WorkItemRelationsBatchResponse = {
  value?: WorkItemRelationsItem[]
}

type WorkItemRelationsItem = {
  id?: number
  relations?: WorkItemRelation[]
}

type PullRequestListResponse = {
  value?: PullRequestApiResponse[]
}

type PullRequestRef = PullRequestArtifactRef

const PULL_REQUEST_LOOKUP_CONCURRENCY = 8
export const WORK_ITEM_BATCH_LIMIT = 200

export function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  if (chunkSize <= 0) {
    return [items]
  }

  const chunks: T[][] = []
  for (let index = 0; index < items.length; index += chunkSize) {
    chunks.push(items.slice(index, index + chunkSize))
  }

  return chunks
}

export function parseEffort(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) {
      return parsed
    }
  }

  return undefined
}

// Precedence order used when a work item tracks effort under more than one field.
export const EFFORT_FIELD_NAMES = [
  'Microsoft.VSTS.Scheduling.Effort',
  'Microsoft.VSTS.Scheduling.StoryPoints',
  'Microsoft.VSTS.Scheduling.Size',
] as const

export function resolveEffort(fields: WorkItemApiItem['fields']): number | undefined {
  return (
    parseEffort(fields?.['Microsoft.VSTS.Scheduling.Effort']) ??
    parseEffort(fields?.['Microsoft.VSTS.Scheduling.StoryPoints']) ??
    parseEffort(fields?.['Microsoft.VSTS.Scheduling.Size'])
  )
}

function resolveSprintName(fields: WorkItemApiItem['fields']): string | undefined {
  const path = fields?.['System.IterationPath']
  if (typeof path !== 'string') {
    return undefined
  }

  const trimmed = path.trim()
  if (!trimmed) {
    return undefined
  }

  const segments = trimmed.split('\\').filter(Boolean)
  return segments.length > 0 ? segments[segments.length - 1] : trimmed
}

function resolveIterationPath(fields: WorkItemApiItem['fields']): string | undefined {
  const path = fields?.['System.IterationPath']
  return typeof path === 'string' && path.trim() ? path.trim() : undefined
}

export function resolveTags(fields: WorkItemApiItem['fields']): string[] {
  const rawTags = fields?.['System.Tags']
  if (typeof rawTags !== 'string') {
    return []
  }

  return rawTags
    .split(';')
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
}

function resolveRecentActivityAt(fields: WorkItemApiItem['fields']): string | undefined {
  const changedDate = fields?.['System.ChangedDate']
  return typeof changedDate === 'string' && changedDate.trim() ? changedDate : undefined
}

function resolveCreatedAt(fields: WorkItemApiItem['fields']): string | undefined {
  const createdDate = fields?.['System.CreatedDate']
  return typeof createdDate === 'string' && createdDate.trim() ? createdDate : undefined
}

function buildPullRequestWebUrl(
  orgName: string,
  projectName: string,
  pullRequest: PullRequestApiResponse,
  fallback: PullRequestRef,
): string {
  const linkedUrl = pullRequest._links?.web?.href
  if (linkedUrl) {
    return linkedUrl
  }

  const repositoryName = pullRequest.repository?.name
  if (repositoryName) {
    return `https://dev.azure.com/${encodeURIComponent(orgName)}/${encodeURIComponent(projectName)}/_git/${encodeURIComponent(repositoryName)}/pullrequest/${fallback.pullRequestId}`
  }

  return `https://dev.azure.com/${encodeURIComponent(orgName)}/${encodeURIComponent(projectName)}/_git/${encodeURIComponent(fallback.repositoryId)}/pullrequest/${fallback.pullRequestId}`
}

/** Fetches a repo's active + completed PR lists once so linked-PR resolution can be a
 * map lookup instead of one GET request per distinct PR. */
async function fetchRepositoryActiveAndCompletedPullRequests(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  repositoryId: string,
  signal?: AbortSignal,
): Promise<Map<number, PullRequestApiResponse>> {
  const responses = await Promise.all(
    (['active', 'completed'] as const).map((status) =>
      client.request<PullRequestListResponse>({
        method: 'GET',
        orgName: team.orgName,
        path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pullrequests`,
        params: {
          'api-version': '7.1',
          'searchCriteria.status': status,
        },
        signal,
      }),
    ),
  )

  const pullRequestsById = new Map<number, PullRequestApiResponse>()
  for (const response of responses) {
    for (const pullRequest of response.value ?? []) {
      if (typeof pullRequest.pullRequestId === 'number') {
        pullRequestsById.set(pullRequest.pullRequestId, pullRequest)
      }
    }
  }

  return pullRequestsById
}

/** Whether a card shows the linked pull request: only active ones that are ready for review. */
function isShownLinkedPullRequest(pullRequest: PullRequestApiResponse): boolean {
  const status = typeof pullRequest.status === 'string' ? pullRequest.status.toLowerCase() : ''
  return status === 'active' && pullRequest.isDraft !== true
}

/** A linked pull request as its work item's card shows it, with its policies and when it was last ready for review. */
async function describeLinkedPullRequest(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  pullRequest: PullRequestApiResponse,
  ref: PullRequestRef,
  pullRequestIconUrl: string | undefined,
  projectId: string | null,
  signal?: AbortSignal,
): Promise<WorkItemPullRequestSummary> {
  const pullRequestId = pullRequest.pullRequestId ?? ref.pullRequestId
  const [policies, readyForReviewAt] = await Promise.all([
    fetchPullRequestPolicies(client, team, pullRequestId, projectId, signal),
    fetchPullRequestReadyForReviewAt(client, team, ref.repositoryId, pullRequestId, signal),
  ])

  return {
    id: pullRequestId,
    repositoryId: ref.repositoryId,
    repositoryName: pullRequest.repository?.name?.trim() || undefined,
    title: pullRequest.title?.trim() || `Pull Request ${ref.pullRequestId}`,
    url: buildPullRequestWebUrl(team.orgName, team.projectName, pullRequest, ref),
    iconUrl: pullRequestIconUrl,
    approvalCount: resolvePullRequestApprovalCount(pullRequest.reviewers),
    reviewState: resolvePullRequestReviewState(pullRequest.reviewers),
    ...policies,
    recentActivityAt: readyForReviewAt ?? pullRequest.creationDate,
  }
}

async function fetchActivePullRequestsByWorkItem(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  refsByWorkItem: Map<number, PullRequestRef[]>,
  pullRequestIconUrl: string | undefined,
  signal?: AbortSignal,
): Promise<Record<number, WorkItemPullRequestSummary[]>> {
  if (refsByWorkItem.size === 0) {
    return {}
  }
  const uniqueRefMap = new Map<string, PullRequestRef>()

  for (const refs of refsByWorkItem.values()) {
    for (const ref of refs) {
      uniqueRefMap.set(`${ref.repositoryId}:${ref.pullRequestId}`, ref)
    }
  }

  if (uniqueRefMap.size === 0) {
    return {}
  }

  const projectId = await fetchProjectId(client, team.orgName, team.projectName, signal)

  // Resolve every linked PR from its repo's active/completed lists (2 calls per distinct
  // repo) instead of issuing one GET per PR — repos are almost always shared across refs.
  const repositoryIds = new Set([...uniqueRefMap.values()].map((ref) => ref.repositoryId))
  const pullRequestsByRepository = new Map<string, Map<number, PullRequestApiResponse>>()
  await Promise.all(
    [...repositoryIds].map(async (repositoryId) => {
      try {
        pullRequestsByRepository.set(
          repositoryId,
          await fetchRepositoryActiveAndCompletedPullRequests(client, team, repositoryId, signal),
        )
      } catch {
        pullRequestsByRepository.set(repositoryId, new Map())
      }
    }),
  )

  const activePullRequestMap = new Map<string, WorkItemPullRequestSummary>()

  await mapWithConcurrency(
    [...uniqueRefMap.entries()],
    PULL_REQUEST_LOOKUP_CONCURRENCY,
    async ([key, ref]) => {
      try {
        const pullRequest = pullRequestsByRepository.get(ref.repositoryId)?.get(ref.pullRequestId)
        if (!pullRequest || !isShownLinkedPullRequest(pullRequest)) {
          return
        }

        activePullRequestMap.set(
          key,
          await describeLinkedPullRequest(client, team, pullRequest, ref, pullRequestIconUrl, projectId, signal),
        )
      } catch {
        // Ignore PR lookup failures so work item rendering still succeeds.
      }
    },
  )

  const result: Record<number, WorkItemPullRequestSummary[]> = {}
  for (const [workItemId, refs] of refsByWorkItem.entries()) {
    const activeForItem: WorkItemPullRequestSummary[] = []

    for (const ref of refs) {
      const key = `${ref.repositoryId}:${ref.pullRequestId}`
      const activePullRequest = activePullRequestMap.get(key)
      if (activePullRequest) {
        activeForItem.push(activePullRequest)
      }
    }

    result[workItemId] = activeForItem
  }

  return result
}

/** The pull requests a work item's relations link to, each once. */
function parsePullRequestRefs(relations: WorkItemRelation[] | undefined): PullRequestRef[] {
  const refs = new Map<string, PullRequestRef>()
  for (const relation of relations ?? []) {
    if (relation.rel !== 'ArtifactLink' || typeof relation.url !== 'string') {
      continue
    }

    const parsed = parsePullRequestArtifactLink(relation.url)
    if (parsed) {
      refs.set(`${parsed.repositoryId.toLowerCase()}:${parsed.pullRequestId}`, parsed)
    }
  }

  return [...refs.values()]
}

/**
 * The pull requests linked to one work item, as Azure DevOps has them now, from the item read with its relations. Each
 * is read by ID, so none is missed in a busy repository. Rejects when one can't be read, so its card keeps the pull
 * requests it shows.
 */
export async function fetchLinkedPullRequests(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  item: Pick<WorkItemApiItem, 'relations'>,
  signal?: AbortSignal,
): Promise<LinkedPullRequests> {
  const refs = parsePullRequestRefs(item.relations)
  if (refs.length === 0) {
    return { active: [], linkedIds: [] }
  }

  const [workItemIconMap, projectId] = await Promise.all([
    fetchWorkItemIconMap(client, team.orgName, signal).catch(() => ({})),
    fetchProjectId(client, team.orgName, team.projectName, signal),
  ])
  const pullRequestIconUrl = getPullRequestIconUrl(workItemIconMap)
  const summaries = await mapWithConcurrency(refs, PULL_REQUEST_LOOKUP_CONCURRENCY, async (ref) => {
    const pullRequest = await client.request<PullRequestApiResponse>({
      method: 'GET',
      orgName: team.orgName,
      path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(ref.repositoryId)}/pullrequests/${ref.pullRequestId}`,
      params: {
        'api-version': '7.1',
      },
      signal,
    })
    return isShownLinkedPullRequest(pullRequest)
      ? describeLinkedPullRequest(client, team, pullRequest, ref, pullRequestIconUrl, projectId, signal)
      : null
  })

  return {
    active: summaries.filter((summary): summary is WorkItemPullRequestSummary => summary !== null),
    linkedIds: refs.map((ref) => ref.pullRequestId),
  }
}

/** Fetches PR artifact links for a set of work items via a separate Relations-expanded
 * request — Azure DevOps rejects combining `$expand` with `fields` on workitemsbatch. */
async function fetchPullRequestRefsByWorkItem(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName'>,
  workItemIds: number[],
  signal?: AbortSignal,
): Promise<Map<number, PullRequestRef[]>> {
  if (workItemIds.length === 0) {
    return new Map()
  }

  const refsByWorkItem = new Map<number, PullRequestRef[]>()
  for (const workItemIdsChunk of chunkArray(workItemIds, WORK_ITEM_BATCH_LIMIT)) {
    const relationsResponse = await client.request<WorkItemRelationsBatchResponse>({
      method: 'GET',
      orgName: team.orgName,
      path: '/_apis/wit/workitems',
      params: {
        'api-version': '7.1',
        ids: workItemIdsChunk.join(','),
        '$expand': 'Relations',
      },
      signal,
    })

    for (const item of relationsResponse.value ?? []) {
      if (typeof item.id !== 'number') {
        continue
      }

      refsByWorkItem.set(item.id, parsePullRequestRefs(item.relations))
    }
  }

  return refsByWorkItem
}

export async function fetchWorkItemIdsByWiql(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  wiqlQuery: string,
  signal?: AbortSignal,
  strict = false,
): Promise<number[]> {
  const wiqlResponse = await client.request<WiqlResponse>({
    method: 'POST',
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/wit/wiql`,
    params: {
      'api-version': '7.1',
    },
    body: {
      query: wiqlQuery,
    },
    signal,
  })

  if (strict && (!Array.isArray(wiqlResponse?.workItems)
    || wiqlResponse.workItems.some((item) => !Number.isSafeInteger(item?.id) || item.id <= 0))) {
    throw new Error('Azure DevOps returned an invalid work-item query response. Refresh to retry.')
  }
  return (wiqlResponse.workItems ?? []).map((item) => item.id)
}

async function fetchWorkItemsByWiql(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  wiqlQuery: string,
  signal?: AbortSignal,
): Promise<WorkItemSummary[]> {
  const ids = await fetchWorkItemIdsByWiql(client, team, wiqlQuery, signal)
  return fetchWorkItemSummariesByIds(client, team, ids, signal)
}

export async function fetchWorkItemSummariesByIds<T extends WorkItemSummary = WorkItemSummary>(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  ids: number[],
  signal?: AbortSignal,
  options: {
    includePullRequests?: boolean
    strictAreaPath?: string
    /** More fields to read, for `extend`. */
    extraFields?: readonly string[]
    /** Adds what the caller needs from the item's other fields to its summary. */
    extend?: (summary: WorkItemSummary, item: WorkItemApiItem) => T
  } = {},
): Promise<T[]> {
  const includePullRequests = options.includePullRequests ?? true
  if (ids.length === 0) {
    return []
  }

  const workItemIconMapPromise = fetchWorkItemIconMap(client, team.orgName, signal)

  const batchResponses = await Promise.all(
    chunkArray(ids, WORK_ITEM_BATCH_LIMIT).map((idsChunk) => client.request<WorkItemsBatchResponse>({
      method: 'POST',
      orgName: team.orgName,
      path: '/_apis/wit/workitemsbatch',
      params: {
        'api-version': '7.1',
      },
      body: {
        ids: idsChunk,
        fields: [
          ...(options.strictAreaPath ? ['System.AreaPath'] : []),
          'System.Title',
          'System.CreatedDate',
          'System.ChangedDate',
          'System.IterationPath',
          'System.WorkItemType',
          'System.AssignedTo',
          'System.CreatedBy',
          'System.State',
          'System.Tags',
          'Microsoft.VSTS.Common.Severity',
          'Microsoft.VSTS.Common.Priority',
          'Microsoft.VSTS.Scheduling.Effort',
          'Microsoft.VSTS.Scheduling.StoryPoints',
          'Microsoft.VSTS.Scheduling.Size',
          ...(options.extraFields ?? []),
        ],
      },
      signal,
    })),
  )

  const workItemIconMap = await workItemIconMapPromise
  if (options.strictAreaPath) {
    const entries = batchResponses.flatMap((response) => response?.value ?? [])
    const returnedIds = new Set(entries.map((item) => item.id))
    if (entries.length !== ids.length || returnedIds.size !== ids.length || ids.some((id) => !returnedIds.has(id))
      || entries.some((item) => ['System.Title', 'System.WorkItemType', 'System.State', 'System.AreaPath']
        .some((field) => typeof item.fields?.[field as keyof NonNullable<WorkItemApiItem['fields']>] !== 'string'))) {
      throw new Error('Azure DevOps returned incomplete attention items. Counts are unavailable; refresh to retry.')
    }
  }
  const pullRequestIconUrl = getPullRequestIconUrl(workItemIconMap)
  const pullRequestRefsByWorkItem = await (async () => {
    if (!includePullRequests) {
      return new Map<number, PullRequestRef[]>()
    }
    try {
      return await fetchPullRequestRefsByWorkItem(client, team, ids, signal)
    } catch {
      return new Map<number, PullRequestRef[]>()
    }
  })()
  const activePullRequestsByWorkItem = await (async () => {
    if (!includePullRequests) {
      return {}
    }
    try {
      return await fetchActivePullRequestsByWorkItem(
        client,
        team,
        pullRequestRefsByWorkItem,
        pullRequestIconUrl,
        signal,
      )
    } catch {
      return {}
    }
  })()

  return batchResponses.flatMap((batchResponse) => batchResponse.value ?? [])
    .filter((item) => {
      if (!options.strictAreaPath) return true
      const area = String(item.fields?.['System.AreaPath']).toLowerCase()
      const root = options.strictAreaPath.toLowerCase()
      return area === root || area.startsWith(`${root}\\`)
    })
    .map((item): T | null => {
      const summary = parseWorkItemSummary(item, team)
      if (!summary) return null
      const full: WorkItemSummary = {
        ...summary,
        activePullRequests: activePullRequestsByWorkItem[summary.id] ?? [],
        linkedPullRequestIds: (pullRequestRefsByWorkItem.get(summary.id) ?? []).map((ref) => ref.pullRequestId),
        workItemIconUrl: workItemIconMap[getIconIdForWorkItemType(summary.workItemType)],
      }
      return options.extend ? options.extend(full, item) : full as T
    })
    .filter((item): item is T => item !== null)
}

export async function fetchAttentionItems(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'areaPath'>,
  tags: readonly string[],
  metadata: ProjectWorkItemTypeInfo,
): Promise<WorkItemSummary[]> {
  if (!tags.length) return []
  const query = buildAttentionItemsWiql(team.projectName, team.areaPath, tags, metadata)
  const ids = [...new Set(await fetchWorkItemIdsByWiql(client, team, query, undefined, true))]
  return fetchAttentionItemsByIds(client, team, ids, tags, metadata)
}

export async function fetchAttentionItemsByIds(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'areaPath'>,
  ids: number[],
  tags: readonly string[],
  metadata: ProjectWorkItemTypeInfo,
): Promise<WorkItemSummary[]> {
  const items = await fetchWorkItemSummariesByIds(client, team, ids, undefined, { includePullRequests: false, strictAreaPath: team.areaPath })
  for (const item of items) {
    if (!attentionStateCategory(item, metadata.statesByType)) {
      throw new Error(`The state of attention item #${item.id} could not be verified. Refresh to retry.`)
    }
  }
  return items.filter((item) => isOpenAttentionItem(item, metadata.statesByType) && matchingAttentionTags(item, tags).length > 0)
}

export function parseWorkItemSummary(
  item: WorkItemApiItem,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
): WorkItemSummary | null {
  if (typeof item.id !== 'number') return null
  const workItemType = typeof item.fields?.['System.WorkItemType'] === 'string' ? item.fields['System.WorkItemType'] : undefined
  return {
    id: item.id,
    kind: 'work-item',
    title: typeof item.fields?.['System.Title'] === 'string'
      ? item.fields['System.Title']
      : `Work Item ${item.id}`,
    createdAt: resolveCreatedAt(item.fields),
    state: typeof item.fields?.['System.State'] === 'string' ? item.fields['System.State'] : undefined,
    recentActivityAt: resolveRecentActivityAt(item.fields),
    severity: typeof item.fields?.['Microsoft.VSTS.Common.Severity'] === 'string'
      ? item.fields['Microsoft.VSTS.Common.Severity']
      : undefined,
    priority: parseEffort(item.fields?.['Microsoft.VSTS.Common.Priority']),
    tags: resolveTags(item.fields),
    sprintName: resolveSprintName(item.fields),
    iterationPath: resolveIterationPath(item.fields),
    workItemUrl: `https://dev.azure.com/${encodeURIComponent(team.orgName)}/${encodeURIComponent(team.projectName)}/_workitems/edit/${item.id}`,
    effort: resolveEffort(item.fields),
    workItemType,
    assignedTo: parseAssignedTo(item.fields?.['System.AssignedTo']),
    createdBy: parseAssignedTo(item.fields?.['System.CreatedBy']),
    status: resolveStatusFromStateAndTags(
      item.fields?.['System.State'],
      item.fields?.['System.Tags'],
    ),
  }
}

export async function fetchWorkItemsForCurrentAndNextIteration(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath' | 'iterationPath'>,
  signal?: AbortSignal,
  options?: {
    includeWorkItemTypes?: string[]
    includeIterationPaths?: string[]
    useDefaultIterationWindow?: boolean
  },
): Promise<WorkItemSummary[]> {
  const wiqlQuery = buildIterationScopedWiql(
    team.projectName,
    team.areaPath,
    team.iterationPath,
    options?.includeWorkItemTypes,
    options?.includeIterationPaths,
    options?.useDefaultIterationWindow,
  )

  return fetchWorkItemsByWiql(client, team, wiqlQuery, signal)
}

/** The finished items of the iterations that the signed-in user has ever been assigned, without their pull requests. */
export async function fetchDoneItemsEverAssignedToMe(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'areaPath'>,
  iterationPaths: readonly string[],
  metadata: ProjectWorkItemTypeInfo,
  signal?: AbortSignal,
): Promise<WorkItemSummary[]> {
  const wiql = buildDoneItemsEverAssignedToMeWiql(team.projectName, team.areaPath, iterationPaths, metadata)
  const ids = await fetchWorkItemIdsByWiql(client, team, wiql, signal, true)
  return fetchWorkItemSummariesByIds(client, team, ids, signal, { includePullRequests: false })
}

export type SprintScopeChanges = {
  /** Work items that were in the iteration as of sprint start. */
  startItemIds: number[]
  /** Items in the iteration at sprint start that are no longer in it (current field values). */
  removedItems: WorkItemSummary[]
}

export async function fetchSprintScopeChanges(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'areaPath'>,
  iterationPath: string,
  sprintStart: string,
  includeWorkItemTypes: string[] = [],
  signal?: AbortSignal,
): Promise<SprintScopeChanges> {
  const [startItemIds, currentItemIds] = await Promise.all([
    fetchWorkItemIdsByWiql(client, team, buildIterationMembershipWiql(team.projectName, team.areaPath, iterationPath, includeWorkItemTypes, sprintStart), signal),
    fetchWorkItemIdsByWiql(client, team, buildIterationMembershipWiql(team.projectName, team.areaPath, iterationPath, includeWorkItemTypes), signal),
  ])
  const currentIds = new Set(currentItemIds)
  const removedIds = startItemIds.filter((id) => !currentIds.has(id))
  const removedItems = await fetchWorkItemSummariesByIds(client, team, removedIds, signal, { includePullRequests: false })
  return { startItemIds, removedItems }
}

/** A work item a sprint close-out may move, with what the review needs beyond its card. */
export type SprintCloseoutCandidate = WorkItemSummary & {
  /** When it was closed, or else when it last changed state: for a done item, when it was finished. */
  completedAt?: string
  parentId?: number
}

export type SprintCloseoutCandidates = {
  /** Every item in the closing sprint. */
  closing: SprintCloseoutCandidate[]
  /** Every item in the sprint after it, for backports; empty without one. */
  next: SprintCloseoutCandidate[]
}

const CLOSEOUT_FIELDS = ['System.Parent', 'Microsoft.VSTS.Common.ClosedDate', 'Microsoft.VSTS.Common.StateChangeDate'] as const

function toCloseoutCandidate(summary: WorkItemSummary, item: WorkItemApiItem): SprintCloseoutCandidate {
  const fields = (item.fields ?? {}) as Record<string, unknown>
  const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)
  const parent = Number(fields['System.Parent'])
  return {
    ...summary,
    completedAt: text(fields['Microsoft.VSTS.Common.ClosedDate']) ?? text(fields['Microsoft.VSTS.Common.StateChangeDate']),
    ...(Number.isSafeInteger(parent) && parent > 0 ? { parentId: parent } : {}),
  }
}

/** The items, read fresh with what a close-out needs; without their pull requests, which the board already has. */
export async function fetchSprintCloseoutItems(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  ids: number[],
  signal?: AbortSignal,
): Promise<SprintCloseoutCandidate[]> {
  return fetchWorkItemSummariesByIds(client, team, [...new Set(ids)], signal, {
    includePullRequests: false,
    extraFields: CLOSEOUT_FIELDS,
    extend: toCloseoutCandidate,
  })
}

/**
 * Every item in the closing sprint and the sprint after it, under the team's area path. No type filter: a close-out
 * moves what the board hides too, so nothing is left behind unseen.
 */
export async function fetchSprintCloseoutCandidates(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName' | 'areaPath'>,
  closingPath: string,
  nextPath: string | null,
  signal?: AbortSignal,
): Promise<SprintCloseoutCandidates> {
  const membership = (path: string) => fetchWorkItemIdsByWiql(client, team, buildIterationMembershipWiql(team.projectName, team.areaPath, path), signal, true)
  const [closingIds, nextIds] = await Promise.all([membership(closingPath), nextPath ? membership(nextPath) : Promise.resolve([])])
  const items = await fetchSprintCloseoutItems(client, team, [...closingIds, ...nextIds], signal)
  const inSprint = (path: string) => (item: SprintCloseoutCandidate) => item.iterationPath?.trim().toLowerCase() === path.trim().toLowerCase()
  // Membership is read again with the items, so one moved between the two reads lands where it is now.
  return {
    closing: items.filter(inSprint(closingPath)),
    next: nextPath ? items.filter(inSprint(nextPath)) : [],
  }
}

async function fetchWorkItemUpdatesById(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  workItemId: number,
  signal?: AbortSignal,
): Promise<WorkItemUpdatesResponse> {
  return client.request<WorkItemUpdatesResponse>({
    method: 'GET',
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/wit/workItems/${workItemId}/updates`,
    params: {
      'api-version': '7.1',
    },
    signal,
  })
}

async function fetchQualityAssuranceWorkItemUpdates(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  workItemIds: number[],
  signal?: AbortSignal,
  fetchWorkItemUpdates?: (workItemId: number, signal?: AbortSignal) => Promise<WorkItemUpdate[]>,
): Promise<{ updatesByItemId: Record<number, WorkItemUpdate[]>; failedItemIds: number[] }> {
  const result: Record<number, WorkItemUpdate[]> = {}
  const failedItemIds: number[] = []

  await mapWithConcurrency(workItemIds, 6, async (workItemId) => {
    try {
      // Prefer the caller's shared/cached fetcher so an item whose history was already
      // pulled for the main board (or assignee resolution) isn't fetched a second time here.
      const updates = fetchWorkItemUpdates
        ? await fetchWorkItemUpdates(workItemId, signal)
        : normalizeUpdates(await fetchWorkItemUpdatesById(client, team, workItemId, signal))
      result[workItemId] = updates
    } catch {
      result[workItemId] = []
      failedItemIds.push(workItemId)
    }
  })

  return { updatesByItemId: result, failedItemIds: failedItemIds.sort((left, right) => left - right) }
}

function normalizeUpdates(response: WorkItemUpdatesResponse) {
  return [...(response.value ?? [])].sort((left, right) => {
    const leftAt = Date.parse(left.revisedDate ?? '') || 0
    const rightAt = Date.parse(right.revisedDate ?? '') || 0
    return leftAt - rightAt
  })
}

export type QualityAssuranceRawData = {
  candidates: WorkItemSummary[]
  updatesByItemId: Record<number, WorkItemUpdate[]>
  failedUpdateItemIds: number[]
}

export async function fetchQualityAssuranceRawData(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>,
  signal?: AbortSignal,
  options?: {
    includeWorkItemTypes?: string[]
    includeIterationPaths?: string[]
    lookbackDays?: number
    fetchWorkItemUpdates?: (workItemId: number, signal?: AbortSignal) => Promise<WorkItemUpdate[]>
  },
): Promise<QualityAssuranceRawData> {
  const lookbackDays = normalizeQaLookbackDays(options?.lookbackDays ?? DEFAULT_QA_LOOKBACK_DAYS)
  const wiqlQuery = buildQaBucketCandidatesWiql(team.projectName, team.areaPath, lookbackDays, options?.includeWorkItemTypes, options?.includeIterationPaths)
  const candidates = await fetchWorkItemsByWiql(client, team, wiqlQuery, signal)
  const { updatesByItemId, failedItemIds } = await fetchQualityAssuranceWorkItemUpdates(
    client,
    team,
    candidates.map((item) => item.id),
    signal,
    options?.fetchWorkItemUpdates,
  )

  return { candidates, updatesByItemId, failedUpdateItemIds: failedItemIds }
}
