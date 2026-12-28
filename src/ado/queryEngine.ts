import type { TeamProfile } from '../appSettings'
import type { AdoRequestOptions } from './httpClient'
import { AdoHttpClient } from './httpClient'
import { assignWorkItem, isAssignmentAccessError } from './workItemAssignmentApi'
import { readWorkItem, updateWorkItemFields, WorkItemConflictError, WorkItemPreconditionError, type WorkItemFieldChanges, type WorkItemFields, type WorkItemPreconditions, type WorkItemReadResult } from './workItemUpdateApi'
import { applyPullRequestPatch, applyWorkItemPatch, workItemUrlFor, type PullRequestPatch, type WorkItemPatch } from './workItemPatch'
import type { IdentityRef } from './identity'
import type { TagRule } from './workItemStatus'
import { WorkItemAssigneeResolver } from './assigneeResolver'
import { fetchIterationWindowInfo, fetchTeamIterations } from './teamIterationsApi'
import { fetchSprintDaysOff, fetchSprintDaysOffForCalendar, updateSprintDaysOffRange } from './sprintDaysOffApi'
import { fetchTeamMembers } from './teamMembersApi'
import { fetchCurrentUser, type CurrentUser } from './currentUserApi'
import { fetchCompletedPullRequests, type CompletedPullRequest } from './completedPullRequestsApi'
import { fetchPullRequestCard, fetchUnlinkedActivePullRequestItems } from './teamPullRequestsApi'
import { fetchTeamSubjectDescriptor } from './teamSettingsApi'
import {
  addPullRequestComment,
  completePullRequest,
  fetchAllowedMergeStrategies,
  fetchTeamPullRequest,
  fetchTeamPullRequestInbox,
  publishDraftPullRequest,
  replaceTeamPullRequest,
  requeueExpiredPullRequestBuild,
  requeueFailedPullRequestBuild,
  type PullRequestCompletion,
  type PullRequestCompletionOptions,
  type PullRequestMergeStrategy,
  type TeamPullRequest,
  type TeamPullRequestInboxResult,
} from './teamPullRequestInboxApi'
import { fetchBacklogBugs, fetchRecentlyClosedBugs, resolveClosedBugStates, resolveCompletedBugStates } from './backlogApi'
import {
  fetchDoneItemsEverAssignedToMe,
  fetchLinkedPullRequests,
  fetchQualityAssuranceRawData,
  fetchSprintCloseoutCandidates,
  fetchSprintCloseoutItems,
  fetchSprintScopeChanges,
  fetchWorkItemsForCurrentAndNextIteration,
  type SprintCloseoutCandidate,
  type SprintCloseoutCandidates,
  type SprintScopeChanges,
} from './workItemsApi'
import { fetchProjectWorkItemTypeInfo, type ProjectWorkItemState, type ProjectWorkItemTypeInfo } from './workItemTypesApi'
import type { BacklogBug, ClosedBug, CurrentIterationInfo, IterationInfo, IterationWindowInfo, LinkedPullRequests, ResolvedWorkItemAssignee, SprintDaysOff, SprintDaysOffChange, TeamIterationOption, TeamMember, TeamMemberLookup, WorkItemPullRequestSummary, WorkItemSummary, WorkItemUpdate, WorkItemUpdatesResponse } from './types'
import type { QualityAssuranceRawData } from './workItemsApi'
import { applyTriagePatch, fetchTriageItems, readTriageFilledText } from './triageApi'
import type { TriageResult, WorkItemPreview } from './types'
import { fetchWorkItemPreview, resolveAdoAttachmentRequest } from './workItemPreviewApi'
import {
  CHILD_LINK,
  fetchParentCandidates,
  fetchUnfulfilledPredecessors,
  fetchWorkItemLinks,
  fetchWorkItemLinkTargets,
  fetchWorkItemLinkTypes,
  getParentCategory,
  PARENT_LINK,
  readParentId,
  sameLinkType,
  searchWorkItems,
  updateWorkItemLinks,
  type WorkItemCurrentLink,
  type WorkItemLinkChange,
  type WorkItemLinkSpec,
  type WorkItemLinkTarget,
  type WorkItemLinkType,
} from './workItemLinksApi'
import { getTriageQueryOptions, hasTriageRules, parseTriageOptions, type TriageQueryOptions } from '../features/standup/utils/triageOptions'
import { fetchAttentionItems, fetchAttentionItemsByIds } from './workItemsApi'
import { parseAttentionTags } from '../features/standup/utils/attentionTags'
import { fetchSavedQuery, fetchSavedQueryLinks, fetchSavedQueryNames, fetchSavedQueryResults, searchSavedQueries } from './savedQueriesApi'
import { fetchSprintMembershipIds, loadSprintRetrospective } from './sprintRetrospectiveApi'
import type { RetrospectiveScope, RetrospectiveSprint, SprintRetrospective } from '../features/standup/utils/sprintRetrospective'
import type { SavedQueryNames, SavedQueryResults, SavedQuerySearchResult, SavedQuerySummary, SavedQueryWorkItemLink } from './savedQueriesApi'

export type { BacklogBug, ClosedBug, CurrentIterationInfo, IterationWindowInfo, SprintDaysOff, SprintDaysOffChange, SprintDaysOffTarget, TeamIterationOption, TeamMember, WorkItemSummary, WorkItemPullRequestSummary, ResolvedWorkItemAssignee, WorkItemUpdate } from './types'
export type {
  PullRequestCompletion,
  PullRequestCompletionOptions,
  PullRequestMergeStrategy,
  TeamPullRequest,
  TeamPullRequestInboxResult,
} from './teamPullRequestInboxApi'
export type { ProjectWorkItemState } from './workItemTypesApi'
export type { CompletedPullRequest } from './completedPullRequestsApi'
export type { SprintCloseoutCandidate, SprintCloseoutCandidates, SprintScopeChanges } from './workItemsApi'
export type AttentionItemsResult = { items: WorkItemSummary[]; syncedAt: number }
export type { WorkItemPatch, PullRequestPatch } from './workItemPatch'

/** A reloaded work item; `pullRequestsUnavailable` when its linked pull requests were asked for but couldn't be read. */
export type WorkItemReload = WorkItemPatch & { pullRequestsUnavailable?: boolean }

/** A link save: the item as saved, or null when it already had the links, and what actually changed. */
export type WorkItemLinkUpdate = { patch: WorkItemPatch | null; added: WorkItemLinkSpec[]; removed: WorkItemLinkSpec[] }

// Shared cache-key builders so a getter and its corresponding `clear*Cache` method can never
// drift apart and silently stop invalidating (each key shape is defined in exactly one place).
function orgProjectCacheKey(team: Pick<TeamProfile, 'orgName' | 'projectName'>): string {
  return `${team.orgName.toLowerCase()}:${team.projectName.toLowerCase()}`
}

function teamSubjectDescriptorCacheKey(team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName'>): string {
  return `${orgProjectCacheKey(team)}:${team.teamName.toLowerCase()}`
}

function iterationWindowCacheKey(team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>): string {
  return `${teamSubjectDescriptorCacheKey(team)}:${team.iterationPath.toLowerCase()}`
}

function workItemUpdatesCacheKey(team: Pick<TeamProfile, 'orgName' | 'projectName'>, itemId: number): string {
  return `${orgProjectCacheKey(team)}:${itemId}`
}

type TeamPullRequestInboxTeam = Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'repoName' | 'teamName'>

function teamPullRequestInboxCacheKey(team: TeamPullRequestInboxTeam): string {
  return `${team.id}:${orgProjectCacheKey(team)}:${JSON.stringify([team.repoName.trim().toLowerCase(), team.teamName.trim().toLowerCase()])}`
}

function backlogBugsCacheKey(team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>): string {
  return `${team.id}:${JSON.stringify([team.orgName.toLowerCase(), team.projectName.toLowerCase(), team.areaPath.toLowerCase()])}`
}

/** How many previewed work items and attachments are kept; moving through a day's queue fits easily. */
const WORK_ITEM_PREVIEW_CACHE_LIMIT = 60
const ATTACHMENT_CACHE_LIMIT = 40
const ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024

// Maps keep insertion order, so the first keys are the oldest.
function dropOldest(cache: Map<string, unknown>, limit: number): void {
  for (const key of cache.keys()) {
    if (cache.size < limit) return
    cache.delete(key)
  }
}

function clearTeamEntries(cache: Map<string, unknown>, teamId?: string): void {
  for (const key of cache.keys()) {
    if (!teamId || key.startsWith(`${teamId}:`)) cache.delete(key)
  }
}

// Each cached value's patched replacement, so callers already awaiting a load get the edits published while it ran.
const patchedValues = new WeakMap<Promise<unknown>, Promise<unknown>>()

/** Rewrites every cached value in place, or those whose keys match. An entry whose load fails is dropped so it can be loaded again. */
function patchCachedValues<T>(
  cache: Map<string, Promise<T>>,
  patch: (value: T) => T | Promise<T>,
  matchesKey: (key: string) => boolean = () => true,
): void {
  for (const [key, cached] of cache) {
    if (!matchesKey(key)) continue
    const patched = cached.then(patch)
    patchedValues.set(cached, patched)
    cache.set(key, patched)
    patched.catch(() => {
      if (cache.get(key) === patched) cache.delete(key)
    })
  }
}

/** A cached value with every patch published since it was asked for; a patch that fails leaves the value as it was. */
async function withLaterPatches<T>(cached: Promise<T>): Promise<T> {
  let value = await cached
  for (let next = patchedValues.get(cached); next; next = patchedValues.get(cached)) {
    cached = next as Promise<T>
    try {
      value = await cached
    } catch {
      break
    }
  }
  return value
}


export class AdoQueryEngine {
  private readonly client: AdoHttpClient
  private readonly assigneeResolver: WorkItemAssigneeResolver
  private readonly teamWorkItemsCache = new Map<string, Promise<WorkItemSummary[]>>()
  private readonly doneItemsCache = new Map<string, Promise<WorkItemSummary[]>>()
  private readonly sprintScopeChangesCache = new Map<string, Promise<SprintScopeChanges>>()
  private readonly sprintRetrospectiveCache = new Map<string, Promise<SprintRetrospective>>()
  private readonly qaRawDataCache = new Map<string, Promise<QualityAssuranceRawData>>()
  private readonly attentionItemsCache = new Map<string, Promise<AttentionItemsResult>>()
  private attentionRevision = 0
  private readonly backlogBugsCache = new Map<string, Promise<BacklogBug[]>>()
  private readonly triageItemsCache = new Map<string, Promise<TriageResult>>()
  private readonly closedBugsCache = new Map<string, Promise<ClosedBug[]>>()
  private readonly unlinkedPullRequestItemsCache = new Map<string, Promise<WorkItemSummary[]>>()
  private readonly teamPullRequestInboxCache = new Map<string, Promise<TeamPullRequestInboxResult>>()
  private readonly teamMembersCache = new Map<string, Promise<TeamMember[]>>()
  private readonly currentUserCache = new Map<string, Promise<CurrentUser | null>>()
  private readonly currentIterationCache = new Map<string, Promise<IterationWindowInfo>>()
  private readonly teamSubjectDescriptorCache = new Map<string, Promise<string | null>>()
  private readonly projectWorkItemStatesCache = new Map<string, Promise<ProjectWorkItemTypeInfo>>()
  private readonly teamIterationsCache = new Map<string, Promise<TeamIterationOption[]>>()
  private readonly sprintDaysOffCache = new Map<string, Promise<SprintDaysOff>>()
  private readonly sprintCalendarDaysOffCache = new Map<string, Promise<SprintDaysOff>>()
  private readonly workItemUpdatesCache = new Map<string, Promise<WorkItemUpdate[]>>()
  private readonly workItemPreviewCache = new Map<string, Promise<WorkItemPreview>>()
  private readonly attachmentCache = new Map<string, Promise<Blob>>()
  private readonly workItemLinkTypesCache = new Map<string, Promise<WorkItemLinkType[]>>()
  private readonly parentCandidatesCache = new Map<string, Promise<WorkItemLinkTarget[]>>()
  private readonly workItemPatchListeners = new Set<(patch: WorkItemPatch) => void>()
  private readonly pullRequestPatchListeners = new Set<(patch: PullRequestPatch) => void>()
  constructor(pat: string, defaultApiVersion = '7.1') {
    this.client = new AdoHttpClient(pat, defaultApiVersion)
    // Route through getWorkItemUpdates so the assignee resolver shares its cache instead of
    // issuing its own duplicate /updates requests for items already fetched elsewhere.
    this.assigneeResolver = new WorkItemAssigneeResolver((team, itemId, signal) => this.getWorkItemUpdates(team, itemId, signal))
  }

  private getOrLoadCached<T>(
    cache: Map<string, Promise<T>>,
    cacheKey: string,
    load: () => Promise<T>,
    forceRefresh?: boolean,
  ): Promise<T> {
    if (!forceRefresh) {
      const cached = cache.get(cacheKey)
      if (cached) {
        return withLaterPatches(cached)
      }
    }

    const promise = load().catch((error: unknown) => {
      if (cache.get(cacheKey) === promise) {
        cache.delete(cacheKey)
      }
      throw error
    })
    cache.set(cacheKey, promise)
    return withLaterPatches(promise)
  }

  private async getProjectWorkItemTypeInfo(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    _signal?: AbortSignal,
  ): Promise<ProjectWorkItemTypeInfo> {
    const cacheKey = orgProjectCacheKey(team)
    return this.getOrLoadCached(this.projectWorkItemStatesCache, cacheKey, () => fetchProjectWorkItemTypeInfo(this.client, team))
  }

  clearProjectWorkItemTypesCache(team: Pick<TeamProfile, 'orgName' | 'projectName'>): void {
    this.projectWorkItemStatesCache.delete(orgProjectCacheKey(team))
  }

  async getProjectWorkItemStates(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName'>,
    signal?: AbortSignal,
  ): Promise<ProjectWorkItemState[]> {
    return (await this.getProjectWorkItemTypeInfo(team, signal)).states
  }

  async getProjectWorkItemTypes(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName'>,
    signal?: AbortSignal,
  ): Promise<string[]> {
    return (await this.getProjectWorkItemTypeInfo(team, signal)).workItemTypes
  }

  /** Each work item type's states in workflow order, keyed by lower-cased type name. */
  async getProjectWorkItemStatesByType(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName'>,
    signal?: AbortSignal,
  ): Promise<Record<string, ProjectWorkItemState[]>> {
    return (await this.getProjectWorkItemTypeInfo(team, signal)).statesByType
  }

  async getTeamIterations(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
    _signal?: AbortSignal,
  ): Promise<TeamIterationOption[]> {
    const cacheKey = team.id
    return this.getOrLoadCached(this.teamIterationsCache, cacheKey, () => fetchTeamIterations(this.client, team))
  }

  async getSprintDaysOff(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
    iteration: Pick<IterationInfo, 'id' | 'startDate' | 'finishDate'>,
    _signal?: AbortSignal,
  ): Promise<SprintDaysOff> {
    const cacheKey = `${team.id}:${iteration.id ?? ''}`
    return this.getOrLoadCached(this.sprintDaysOffCache, cacheKey, () => fetchSprintDaysOff(this.client, team, iteration))
  }

  /** Complete, strict days-off data for the calendar; a failed endpoint must not look like an empty schedule. */
  async getSprintDaysOffForCalendar(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
    iteration: Pick<IterationInfo, 'id' | 'startDate' | 'finishDate'>,
    options?: { forceRefresh?: boolean },
  ): Promise<SprintDaysOff> {
    const cacheKey = `${team.id}:${iteration.id ?? ''}`
    return this.getOrLoadCached(
      this.sprintCalendarDaysOffCache,
      cacheKey,
      () => fetchSprintDaysOffForCalendar(this.client, team, iteration),
      options?.forceRefresh,
    )
  }

  /** Saves one sprint's team or member schedule. Both save and undo invalidate calendar and forecast reads. */
  async updateSprintDaysOff(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
    iteration: Pick<IterationInfo, 'id' | 'startDate' | 'finishDate'>,
    change: SprintDaysOffChange,
  ): Promise<(() => Promise<void>) | null> {
    const cacheKey = `${team.id}:${iteration.id ?? ''}`
    const invalidate = () => {
      this.sprintDaysOffCache.delete(cacheKey)
      this.sprintCalendarDaysOffCache.delete(cacheKey)
    }
    const undo = await updateSprintDaysOffRange(this.client, team, iteration, change).finally(invalidate)
    return undo && (() => undo().finally(invalidate))
  }

  async getTeamMembers(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'teamName'>,
    _signal?: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<TeamMember[]> {
    const cacheKey = team.id
    return this.getOrLoadCached(this.teamMembersCache, cacheKey, () => fetchTeamMembers(this.client, team), options?.forceRefresh)
  }

  /** The signed-in user, or null when Azure DevOps does not say who that is. Read once per organization. */
  async getCurrentUser(team: Pick<TeamProfile, 'orgName'>, signal?: AbortSignal): Promise<CurrentUser | null> {
    return this.getOrLoadCached(this.currentUserCache, team.orgName.toLowerCase(), () => fetchCurrentUser(this.client, team.orgName, signal))
  }

  async getWorkItemsForCurrentAndNextIteration(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath' | 'iterationPath'>,
    _signal?: AbortSignal,
    options?: {
      forceRefresh?: boolean
      includeWorkItemTypes?: string[]
      includeIterationPaths?: string[]
      useDefaultIterationWindow?: boolean
    },
  ): Promise<WorkItemSummary[]> {
    const sortedTypes = [...(options?.includeWorkItemTypes ?? [])].sort()
    const sortedIterations = [...(options?.includeIterationPaths ?? [])].sort()
    const typesKey = sortedTypes.length > 0 ? `types:${sortedTypes.join(',').toLowerCase()}` : ''
    const iterationsKey = sortedIterations.length > 0 ? `iters:${sortedIterations.join(',').toLowerCase()}` : ''
    const iterationWindowKey = options?.useDefaultIterationWindow ? 'iters:default-window' : 'iters:all'
    const filterKey = [typesKey, iterationsKey, iterationWindowKey].filter(Boolean).join('|')
    const cacheKey = filterKey ? `${team.id}:${filterKey}` : team.id

    return this.getOrLoadCached(this.teamWorkItemsCache, cacheKey, () => fetchWorkItemsForCurrentAndNextIteration(this.client, team, undefined, {
      includeWorkItemTypes: sortedTypes,
      includeIterationPaths: sortedIterations,
      useDefaultIterationWindow: options?.useDefaultIterationWindow,
    }), options?.forceRefresh)
  }

  /**
   * The finished items of the iterations that the signed-in user has ever been assigned, for My assignments' older Done
   * items. Read only when asked for, since a long-tenured developer's finished work is large. The request is shared, so
   * a caller leaving early does not cancel it for the next.
   */
  async getDoneItemsEverAssignedToMe(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>,
    iterationPaths: readonly string[],
  ): Promise<WorkItemSummary[]> {
    const cacheKey = `${team.id}:${iterationPaths.map((path) => path.toLowerCase()).sort().join('|')}`
    return this.getOrLoadCached(this.doneItemsCache, cacheKey, async () =>
      fetchDoneItemsEverAssignedToMe(this.client, team, iterationPaths, await this.getProjectWorkItemTypeInfo(team)))
  }

  async getQualityAssuranceRawData(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>,
    _signal?: AbortSignal,
    options?: { forceRefresh?: boolean; includeWorkItemTypes?: string[]; includeIterationPaths?: string[]; lookbackDays?: number },
  ): Promise<QualityAssuranceRawData> {
    const sortedTypes = [...(options?.includeWorkItemTypes ?? [])].sort()
    const sortedIterations = [...(options?.includeIterationPaths ?? [])].sort()
    const typesKey = sortedTypes.length > 0 ? `types:${sortedTypes.join(',').toLowerCase()}` : ''
    const iterationsKey = sortedIterations.length > 0 ? `iters:${sortedIterations.join(',').toLowerCase()}` : ''
    const lookbackKey = typeof options?.lookbackDays === 'number' ? `lookback:${options.lookbackDays}` : ''
    const filterKey = [typesKey, iterationsKey, lookbackKey].filter(Boolean).join('|')
    const cacheKey = filterKey ? `${team.id}:${filterKey}` : team.id

    return this.getOrLoadCached(this.qaRawDataCache, cacheKey, () => fetchQualityAssuranceRawData(this.client, team, undefined, {
      includeWorkItemTypes: sortedTypes,
      includeIterationPaths: sortedIterations,
      lookbackDays: options?.lookbackDays,
      fetchWorkItemUpdates: (itemId) => this.getWorkItemUpdates(team, itemId),
    }), options?.forceRefresh)
  }

  async getBacklogBugs(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>,
    _signal?: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<BacklogBug[]> {
    return this.getOrLoadCached(this.backlogBugsCache, backlogBugsCacheKey(team), async () => {
      // WIQL cannot filter on a state category, so exclude the Bug type's closed states by name.
      const { statesByType } = await this.getProjectWorkItemTypeInfo(team)
      return fetchBacklogBugs(this.client, team, resolveClosedBugStates(statesByType['bug']))
    }, options?.forceRefresh)
  }

  /**
   * Which items were planned, added, completed, carried over, or moved out of a past sprint, from their history.
   * Closed sprints don't change, so results stay cached until a forced refresh, which also rereads item histories.
   */
  async getSprintRetrospective(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>,
    sprint: RetrospectiveSprint,
    neighbors: { next: RetrospectiveScope['nextSprint']; previous: RetrospectiveScope['previousSprint'] },
    options?: { includeWorkItemTypes?: string[]; testingStates?: readonly string[]; forceRefresh?: boolean },
  ): Promise<SprintRetrospective> {
    const types = [...(options?.includeWorkItemTypes ?? [])].map((type) => type.toLowerCase()).sort()
    const testingStates = [...(options?.testingStates ?? [])].map((state) => state.trim().toLowerCase()).sort()
    const { next, previous } = neighbors
    const cacheKey = `${team.id}:${JSON.stringify([
      team.areaPath.toLowerCase(), sprint.path.toLowerCase(), sprint.startDate, sprint.finishDate,
      next?.path.toLowerCase() ?? null, next?.startDate ?? null,
      previous?.path.toLowerCase() ?? null, previous?.finishDate ?? null,
      types, testingStates,
    ])}`
    return this.getOrLoadCached(this.sprintRetrospectiveCache, cacheKey, async () => {
      const [ids, statesByType] = await Promise.all([
        fetchSprintMembershipIds(this.client, team, sprint),
        this.getProjectWorkItemStatesByType(team),
      ])
      if (options?.forceRefresh) this.clearWorkItemUpdatesCache(team, ids)
      return loadSprintRetrospective(ids, (id) => this.getWorkItemUpdates(team, id), sprint, {
        areaPath: team.areaPath,
        workItemTypes: types,
        statesByType,
        nextSprint: next,
        previousSprint: previous,
        testingStates,
      })
    }, options?.forceRefresh)
  }

  async getSprintScopeChanges(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>,
    iterationPath: string,
    sprintStart: string,
    _signal?: AbortSignal,
    options?: { includeWorkItemTypes?: string[]; forceRefresh?: boolean },
  ): Promise<SprintScopeChanges> {
    const sortedTypes = [...(options?.includeWorkItemTypes ?? [])].sort()
    const cacheKey = `${team.id}:${JSON.stringify([team.areaPath.toLowerCase(), iterationPath.toLowerCase(), sprintStart, sortedTypes.map((type) => type.toLowerCase())])}`
    return this.getOrLoadCached(this.sprintScopeChangesCache, cacheKey, () => fetchSprintScopeChanges(
      this.client,
      team,
      iterationPath,
      sprintStart,
      sortedTypes,
    ), options?.forceRefresh)
  }

  /**
   * Every work item in the closing sprint and in the sprint after it, under the team's area path and of every type,
   * read fresh for a sprint close-out to review. Never cached: the review shows what Azure DevOps has now.
   */
  async getSprintCloseoutCandidates(
    team: Pick<TeamProfile, 'orgName' | 'projectName' | 'areaPath'>,
    closingPath: string,
    nextPath: string | null,
    signal?: AbortSignal,
  ): Promise<SprintCloseoutCandidates> {
    return fetchSprintCloseoutCandidates(this.client, team, closingPath, nextPath, signal)
  }

  /** The work items a close-out moved, read fresh, so undoing it can leave alone any moved since. */
  async getSprintCloseoutItems(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    ids: number[],
    signal?: AbortSignal,
  ): Promise<SprintCloseoutCandidate[]> {
    return fetchSprintCloseoutItems(this.client, team, ids, signal)
  }

  clearDevelopmentDataCache(teamId?: string): void {
    clearTeamEntries(this.workItemPreviewCache, teamId)
    if (teamId) {
      for (const key of this.sprintScopeChangesCache.keys()) {
        if (key.startsWith(`${teamId}:`)) {
          this.sprintScopeChangesCache.delete(key)
        }
      }
      // Team work-item cache keys can be compound (`${teamId}:types:<...>`) when type filters
      // are active, so clear every entry belonging to this team.
      for (const key of this.teamWorkItemsCache.keys()) {
        if (key === teamId || key.startsWith(`${teamId}:`)) {
          this.teamWorkItemsCache.delete(key)
        }
      }
      for (const key of this.unlinkedPullRequestItemsCache.keys()) {
        if (key.startsWith(`${teamId}:`)) {
          this.unlinkedPullRequestItemsCache.delete(key)
        }
      }
      clearTeamEntries(this.sprintDaysOffCache, teamId)
      clearTeamEntries(this.sprintCalendarDaysOffCache, teamId)
      clearTeamEntries(this.doneItemsCache, teamId)
      this.clearTeamPullRequestInbox(teamId)
      return
    }

    this.teamWorkItemsCache.clear()
    this.doneItemsCache.clear()
    this.sprintScopeChangesCache.clear()
    this.sprintDaysOffCache.clear()
    this.sprintCalendarDaysOffCache.clear()
    this.unlinkedPullRequestItemsCache.clear()
    this.teamPullRequestInboxCache.clear()
  }

  clearQualityAssuranceDataCache(teamId?: string): void {
    this.clearAttentionDataCache(teamId)
    if (teamId) {
      for (const key of this.qaRawDataCache.keys()) {
        if (key === teamId || key.startsWith(`${teamId}:`)) {
          this.qaRawDataCache.delete(key)
        }
      }
      return
    }

    this.qaRawDataCache.clear()
  }

  clearAttentionDataCache(teamId?: string): void {
    this.attentionRevision++
    clearTeamEntries(this.attentionItemsCache, teamId)
  }

  async getAttentionItems(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>,
    tags: readonly string[],
  ): Promise<AttentionItemsResult> {
    const normalized = parseAttentionTags(tags).sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
    if (!normalized.length) return { items: [], syncedAt: Date.now() }
    const key = `${backlogBugsCacheKey(team)}:${JSON.stringify(normalized.map((tag) => tag.toLowerCase()))}`
    let revision: number
    let result: AttentionItemsResult
    do {
      revision = this.attentionRevision
      result = await this.getOrLoadCached(this.attentionItemsCache, key, async () => ({
        items: await fetchAttentionItems(this.client, team, normalized, await this.getProjectWorkItemTypeInfo(team)),
        syncedAt: Date.now(),
      }))
      // A save can admit an item absent from the old result or move one out of this area.
    } while (revision !== this.attentionRevision)
    return result
  }

  /** Rechecks one changed item against the team's Attention rules without rerunning the list query. */
  async getAttentionItem(
    team: Pick<TeamProfile, 'orgName' | 'projectName' | 'areaPath'>,
    id: number,
    tags: readonly string[],
  ): Promise<WorkItemSummary | null> {
    const [item] = await fetchAttentionItemsByIds(this.client, team, [id], tags, await this.getProjectWorkItemTypeInfo(team))
    return item ?? null
  }

  clearBacklogDataCache(teamId?: string): void {
    clearTeamEntries(this.workItemPreviewCache, teamId)
    if (teamId) {
      for (const key of this.backlogBugsCache.keys()) {
        if (key.startsWith(`${teamId}:`)) {
          this.backlogBugsCache.delete(key)
        }
      }
      return
    }

    this.backlogBugsCache.clear()
  }

  /** The details the preview panel shows for a work item, kept for the most recently previewed items until a refresh. */
  async getWorkItemPreview(team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName'>, id: number): Promise<WorkItemPreview> {
    const key = `${team.id}:${orgProjectCacheKey(team)}:${id}`
    if (!this.workItemPreviewCache.has(key)) dropOldest(this.workItemPreviewCache, WORK_ITEM_PREVIEW_CACHE_LIMIT)
    return this.getOrLoadCached(this.workItemPreviewCache, key, () => fetchWorkItemPreview(this.client, team, id))
  }

  /** Saved queries in the selected project whose names match `search`, capped at ADO's first page of matches. */
  async searchSavedQueries(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    search: string,
    signal?: AbortSignal,
  ): Promise<SavedQuerySearchResult> {
    return searchSavedQueries(this.client, team, search, signal)
  }

  /** Display names for pinned queries; any that cannot be read are left out. */
  async getSavedQueryNames(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    ids: readonly string[],
    signal?: AbortSignal,
  ): Promise<SavedQueryNames> {
    return fetchSavedQueryNames(this.client, team, ids, signal)
  }

  /** A saved query's definition, without running it. */
  async getSavedQuery(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    id: string,
    signal?: AbortSignal,
  ): Promise<SavedQuerySummary> {
    return fetchSavedQuery(this.client, team, id, signal)
  }

  /** Runs a saved flat query and reads its dynamic fields in bounded batches. */
  async getSavedQueryResults(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    id: string,
    signal?: AbortSignal,
  ): Promise<SavedQueryResults> {
    return fetchSavedQueryResults(this.client, team, id, signal)
  }

  /** Reads the linked work items after the query result is available. */
  async getSavedQueryLinks(
    team: Pick<TeamProfile, 'orgName'>,
    ids: readonly number[],
    signal?: AbortSignal,
  ): Promise<Record<number, SavedQueryWorkItemLink[]>> {
    return fetchSavedQueryLinks(this.client, team, ids, signal)
  }

  /**
   * A file attached to a work item in `orgName`, such as a pasted screenshot, or null for any other URL, which is never
   * requested. Attachments never change, so they are kept until the most recent ones push them out.
   */
  getWorkItemAttachment(src: string, orgName: string): Promise<Blob> | null {
    const request = resolveAdoAttachmentRequest(src, orgName)
    if (!request) return null
    const key = `${request.orgName.toLowerCase()}${request.path.toLowerCase()}`
    if (!this.attachmentCache.has(key)) dropOldest(this.attachmentCache, ATTACHMENT_CACHE_LIMIT)
    return this.getOrLoadCached(this.attachmentCache, key, () => this.client.requestBlob({ ...request, maxBytes: ATTACHMENT_MAX_BYTES }))
  }

  async getTriageItems(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>,
    options: TriageQueryOptions,
  ): Promise<TriageResult> {
    const normalized = getTriageQueryOptions(parseTriageOptions(options))
    if (!hasTriageRules(normalized)) return { items: [], warnings: [] }
    const key = `${backlogBugsCacheKey(team)}:${JSON.stringify({
      tags: normalized.tags.map((tag) => tag.toLowerCase()).sort(),
      includeNewBugs: normalized.includeNewBugs,
      excludedIterationPaths: normalized.excludedIterationPaths.map((path) => path.toLowerCase()).sort(),
    })}`
    return this.getOrLoadCached(this.triageItemsCache, key, async () =>
      fetchTriageItems(this.client, team, normalized, await this.getProjectWorkItemTypeInfo(team)))
  }

  /** The team's Bugs closed in the last `days` days, which Triage compares new items with as possible regressions. */
  async getRecentlyClosedBugs(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>,
    days: number,
  ): Promise<ClosedBug[]> {
    return this.getOrLoadCached(this.closedBugsCache, `${backlogBugsCacheKey(team)}:${days}`, async () => {
      const { statesByType } = await this.getProjectWorkItemTypeInfo(team)
      return fetchRecentlyClosedBugs(this.client, team, resolveCompletedBugStates(statesByType['bug']), days)
    })
  }

  /** Clears the Triage queue, the closed bugs its similar items compare with, the previewed items, and likely parents. */
  clearTriageDataCache(teamId?: string): void {
    for (const cache of [this.triageItemsCache, this.closedBugsCache]) {
      for (const key of cache.keys()) {
        if (!teamId || key.startsWith(`${teamId}:`)) cache.delete(key)
      }
    }
    clearTeamEntries(this.workItemPreviewCache, teamId)
    this.parentCandidatesCache.clear()
  }

  clearTeamIterationsCache(teamId: string): void {
    this.teamIterationsCache.delete(teamId)
  }

  clearTeamMetadataCaches(
    team?: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
  ): void {
    if (!team) {
      this.teamMembersCache.clear()
      this.currentIterationCache.clear()
      this.teamSubjectDescriptorCache.clear()
      this.teamIterationsCache.clear()
      this.workItemUpdatesCache.clear()
      return
    }

    this.teamMembersCache.delete(team.id)
    this.currentIterationCache.delete(iterationWindowCacheKey(team))
    this.teamSubjectDescriptorCache.delete(teamSubjectDescriptorCacheKey(team))
    this.teamIterationsCache.delete(team.id)
  }

  clearWorkItemUpdatesCache(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    itemIds: Iterable<number>,
  ): void {
    for (const itemId of itemIds) {
      this.workItemUpdatesCache.delete(workItemUpdatesCacheKey(team, itemId))
    }
  }

  async resolveWorkItemAssignee(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    teamMemberLookup: TeamMemberLookup,
    workItem: WorkItemSummary,
    signal?: AbortSignal,
  ): Promise<ResolvedWorkItemAssignee> {
    return this.assigneeResolver.resolveWorkItemAssignee(team, teamMemberLookup, workItem, signal)
  }

  async request<T>(options: AdoRequestOptions): Promise<T> {
    return this.client.request<T>(options)
  }

  async assignWorkItem(team: TeamProfile, item: WorkItemSummary, developer: IdentityRef, tagRules: TagRule[]): Promise<WorkItemSummary> {
    let assigned: WorkItemSummary
    try {
      assigned = await assignWorkItem(this.client, team, item, developer, tagRules)
    } catch (error) {
      // A denied write changed nothing. Otherwise the item may have changed, so every page reloads it when next shown;
      // other configured teams can share the item, so this spans team cache keys.
      if (!isAssignmentAccessError(error)) {
        this.clearDevelopmentDataCache()
        this.clearBacklogDataCache()
        this.clearTriageDataCache()
        this.clearQualityAssuranceDataCache()
        this.clearWorkItemUpdatesCache(team, [item.id])
      }
      throw error
    }
    this.patchCachedAssignee(assigned)
    return assigned
  }

  /**
   * Writes a saved assignment into every cached list that holds the item, for any team, so no page reloads to show it.
   * Work item IDs repeat across organizations, so the item's URL identifies it. Its cached history keeps the previous
   * revision until the next refresh, so showing the assignment costs no history reads either.
   */
  private patchCachedAssignee(assigned: WorkItemSummary): void {
    this.clearAttentionDataCache()
    const url = assigned.workItemUrl?.toLowerCase()
    const patch = <T extends { id: number; workItemUrl?: string; assignedTo?: IdentityRef }>(items: T[]): T[] =>
      items.map((item) => item.id === assigned.id && item.workItemUrl?.toLowerCase() === url ? { ...item, assignedTo: assigned.assignedTo } : item)
    patchCachedValues(this.teamWorkItemsCache, patch)
    patchCachedValues(this.backlogBugsCache, patch)
    patchCachedValues(this.triageItemsCache, (result) => ({ ...result, items: patch(result.items) }))
    patchCachedValues(this.qaRawDataCache, (data) => ({ ...data, candidates: patch(data.candidates) }))
  }

  getUnfulfilledPredecessors(team: Pick<TeamProfile, 'orgName' | 'projectName'>, ids: number[], signal?: AbortSignal) {
    return fetchUnfulfilledPredecessors(this.client, team, ids, async (projectName) =>
      (await this.getProjectWorkItemTypeInfo({ orgName: team.orgName, projectName })).statesByType, signal)
  }

  /**
   * Saves changes to a work item's fields, then shows them in every cached list and every subscribed view, for any team,
   * without a reload. When someone else changed one of the fields meanwhile, nothing is saved and the views show their
   * value instead.
   *
   * @param expected The values the view showed for the changed fields and any other fields required by a preview.
   * @param options.preconditions What else must still hold, such as the item's state; otherwise nothing is saved and
   *   the views show the item as it is now.
   * @param options.bulk The save is one of many in a bulk change; see WorkItemPatch.bulk.
   */
  async updateWorkItem(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    id: number,
    changes: WorkItemFieldChanges,
    expected: Partial<WorkItemFields>,
    options: { preconditions?: WorkItemPreconditions; bulk?: boolean } = {},
  ): Promise<WorkItemPatch> {
    const { preconditions, bulk } = options
    try {
      return this.publishWorkItem(team, id, await updateWorkItemFields(this.client, team, id, changes, expected, preconditions), undefined, undefined, bulk)
    } catch (error) {
      if (error instanceof WorkItemConflictError || error instanceof WorkItemPreconditionError) {
        this.publishWorkItem(team, id, { item: error.item, fields: error.current }, undefined, undefined, bulk)
      }
      throw error
    }
  }

  /**
   * Reads one work item fresh from Azure DevOps and shows it in every cached list and subscribed view. With
   * `pullRequests`, its linked pull requests are read too, for cards that show them; when those can't be read, the
   * fields are still shown and the cards keep the pull requests they had.
   */
  async reloadWorkItem(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    id: number,
    options: { pullRequests?: boolean } = {},
  ): Promise<WorkItemReload> {
    const read = await readWorkItem(this.client, team, id, { relations: options.pullRequests })
    if (!options.pullRequests) return this.publishWorkItem(team, id, read)
    let pullRequests: LinkedPullRequests | undefined
    try {
      pullRequests = await fetchLinkedPullRequests(this.client, team, read.item)
    } catch {
      return { ...this.publishWorkItem(team, id, read), pullRequestsUnavailable: true }
    }
    return this.publishWorkItem(team, id, read, pullRequests)
  }

  /**
   * Adds and removes links between a work item and others in one save, then shows the item, with its parent, in every
   * cached list and subscribed view. An item it became, or stopped being, the parent of shows its new parent too, and
   * every linked item's details show the link from its side.
   *
   * @param options.titles Titles the view knows for linked items, so a new parent shows its title without another read.
   */
  async updateWorkItemLinks(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    id: number,
    change: WorkItemLinkChange,
    options: { titles?: Readonly<Record<number, string>> } = {},
  ): Promise<WorkItemLinkUpdate> {
    const result = await updateWorkItemLinks(this.client, team, id, change)
    const { added, removed } = result
    if (!added.length && !removed.length) return { patch: null, added, removed }
    const changed = [...added, ...removed]
    const parentId = readParentId(result.item)
    let parentTitle = parentId === undefined ? undefined : options.titles?.[parentId]
    if (parentId !== undefined && !parentTitle && changed.some((link) => sameLinkType(link.rel, PARENT_LINK))) {
      parentTitle = (await fetchWorkItemLinkTargets(this.client, team.orgName, [parentId]).catch(() => []))[0]?.title
    }
    const patch = this.publishWorkItem(team, id, result, undefined, parentTitle)
    for (const link of changed) this.clearWorkItemPreview(team, link.targetId)
    const children = [...new Set(changed.filter((link) => sameLinkType(link.rel, CHILD_LINK)).map((link) => link.targetId))]
    await Promise.all(children.map(async (childId) => {
      try {
        const read = await readWorkItem(this.client, team, childId)
        this.publishWorkItem(team, childId, read, undefined, readParentId(read.item) === id ? result.fields.title : undefined)
      } catch {
        // The link is saved; the child shows its new parent when it next loads.
      }
    }))
    return { patch, added, removed }
  }

  /** The item's links to other work items, read fresh, with what the picker shows of each linked item. */
  async getWorkItemLinks(team: Pick<TeamProfile, 'orgName' | 'projectName'>, id: number): Promise<WorkItemCurrentLink[]> {
    return fetchWorkItemLinks(this.client, team, id)
  }

  /** The organization's link types beyond the common ones, such as Tested By. */
  async getWorkItemLinkTypes(team: Pick<TeamProfile, 'orgName'>): Promise<WorkItemLinkType[]> {
    return this.getOrLoadCached(this.workItemLinkTypesCache, team.orgName.trim().toLowerCase(), () => fetchWorkItemLinkTypes(this.client, team.orgName))
  }

  /** Work items to link to: the one an ID or address names, or the project's items with the typed words in their titles. */
  async searchWorkItems(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    query: string,
    options: { excludeId?: number } = {},
  ): Promise<WorkItemLinkTarget[]> {
    return searchWorkItems(this.client, team, query, options)
  }

  /**
   * The open items under the team's area path one backlog level above the type, such as its Features for a Bug: the
   * likely parents for its new items. Null when the type has no level above it.
   */
  async getParentCandidates(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>,
    workItemType: string | undefined,
  ): Promise<{ label: string; items: WorkItemLinkTarget[] } | null> {
    const level = getParentCategory(workItemType)
    if (!level) return null
    const key = `${team.id}:${orgProjectCacheKey(team)}:${team.areaPath.trim().toLowerCase()}:${level.category}`
    const items = await this.getOrLoadCached(this.parentCandidatesCache, key, async () => {
      const { statesByType } = await this.getProjectWorkItemTypeInfo(team)
      return fetchParentCandidates(this.client, team, level.category, statesByType)
    })
    return { label: level.label, items }
  }

  /**
   * Reads one pull request card fresh from Azure DevOps and shows it in every cached list and subscribed view, or takes
   * it off them once the board no longer shows it.
   */
  async reloadPullRequest(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    pullRequest: Pick<WorkItemPullRequestSummary, 'id' | 'repositoryId' | 'repositoryName' | 'iconUrl'>,
  ): Promise<PullRequestPatch> {
    const { card, status } = await fetchPullRequestCard(this.client, team, pullRequest)
    const patch: PullRequestPatch = { id: pullRequest.id, repositoryId: pullRequest.repositoryId, card, status }
    patchCachedValues(this.unlinkedPullRequestItemsCache, (items) => applyPullRequestPatch(items, patch))
    for (const listener of this.pullRequestPatchListeners) listener(patch)
    return patch
  }

  /** Calls the listener with each pull request card reloaded, so views holding it can update it in place. */
  subscribePullRequestPatches(listener: (patch: PullRequestPatch) => void): () => void {
    this.pullRequestPatchListeners.add(listener)
    return () => {
      this.pullRequestPatchListeners.delete(listener)
    }
  }

  /**
   * Shows fields in every subscribed view without saving or caching them: an edit while it saves, or the item as it was
   * when the save fails.
   */
  previewWorkItemFields(team: Pick<TeamProfile, 'orgName' | 'projectName'>, id: number, fields: WorkItemFields): void {
    const patch: WorkItemPatch = { id, workItemUrl: workItemUrlFor(team, id), fields, preview: true }
    for (const listener of this.workItemPatchListeners) listener(patch)
  }

  /** Calls the listener with each work item saved or reloaded, so views holding it can update it in place. */
  subscribeWorkItemPatches(listener: (patch: WorkItemPatch) => void): () => void {
    this.workItemPatchListeners.add(listener)
    return () => {
      this.workItemPatchListeners.delete(listener)
    }
  }

  private publishWorkItem(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    id: number,
    { item, fields }: WorkItemReadResult,
    pullRequests?: LinkedPullRequests,
    parentTitle?: string,
    bulk = false,
  ): WorkItemPatch {
    this.clearAttentionDataCache()
    const changedAt = (item.fields as Record<string, unknown> | undefined)?.['System.ChangedDate']
    const patch: WorkItemPatch = { id, workItemUrl: workItemUrlFor(team, id), fields, changedAt: typeof changedAt === 'string' ? changedAt : undefined }
    patch.filledText = readTriageFilledText(item.fields ?? {})
    if (bulk) patch.bulk = true
    if (pullRequests) patch.pullRequests = pullRequests
    // Azure DevOps returns every field it has, so an item without System.Parent has no parent.
    const parentId = readParentId(item)
    patch.parent = parentId === undefined ? null : { id: parentId, ...(parentTitle ? { title: parentTitle } : {}) }
    const apply = <T extends { id: number; workItemUrl?: string; title: string }>(items: T[]) => applyWorkItemPatch(items, patch)
    patchCachedValues(this.teamWorkItemsCache, apply)
    patchCachedValues(this.backlogBugsCache, apply)
    patchCachedValues(this.triageItemsCache, (result) => applyTriagePatch(result, patch))
    // The item's history and details now have a newer revision.
    this.clearWorkItemUpdatesCache(team, [id])
    // QA sorts items by their history, so a QA list holding the item also takes its new history.
    patchCachedValues(this.qaRawDataCache, async (data) => {
      const candidates = apply(data.candidates)
      if (candidates === data.candidates) return data
      return { ...data, candidates, ...await this.getQualityAssuranceItemHistory(team, data, id) }
    })
    this.clearWorkItemPreview(team, id)
    for (const listener of this.workItemPatchListeners) listener(patch)
    return patch
  }

  private clearWorkItemPreview(team: Pick<TeamProfile, 'orgName' | 'projectName'>, id: number): void {
    const previewSuffix = `:${orgProjectCacheKey(team)}:${id}`
    for (const key of this.workItemPreviewCache.keys()) {
      if (key.endsWith(previewSuffix)) this.workItemPreviewCache.delete(key)
    }
  }

  /** A QA list's history with one item's history read again; when that read fails, QA marks the item's history unavailable. */
  async getQualityAssuranceItemHistory(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    data: Pick<QualityAssuranceRawData, 'updatesByItemId' | 'failedUpdateItemIds'>,
    id: number,
  ): Promise<Pick<QualityAssuranceRawData, 'updatesByItemId' | 'failedUpdateItemIds'>> {
    const failedUpdateItemIds = data.failedUpdateItemIds.filter((failedId) => failedId !== id)
    try {
      return { updatesByItemId: { ...data.updatesByItemId, [id]: await this.getWorkItemUpdates(team, id) }, failedUpdateItemIds }
    } catch {
      const { [id]: _stale, ...updatesByItemId } = data.updatesByItemId
      return { updatesByItemId, failedUpdateItemIds: [...failedUpdateItemIds, id] }
    }
  }

  /** Cached wrapper around the work item `/updates` (revision history) endpoint, shared by any
   * feature that needs to replay a work item's field history (e.g. change highlights, effort-flow chart). */
  async getWorkItemUpdates(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    itemId: number,
    _signal?: AbortSignal,
  ): Promise<WorkItemUpdate[]> {
    // PR-only cards use synthetic negative IDs, not Azure DevOps work-item IDs.
    if (itemId <= 0) {
      return []
    }

    const cacheKey = workItemUpdatesCacheKey(team, itemId)
    return this.getOrLoadCached(this.workItemUpdatesCache, cacheKey, async () => {
      const response = await this.client.request<WorkItemUpdatesResponse>({
        method: 'GET',
        orgName: team.orgName,
        path: `/${encodeURIComponent(team.projectName)}/_apis/wit/workItems/${itemId}/updates`,
        params: {
          'api-version': '7.1',
        },
      })

      if (!response || !Array.isArray(response.value)) {
        throw new Error('Azure DevOps returned an invalid work-item history response.')
      }

      return response.value
    })
  }

  async getTeamSubjectDescriptor(
    team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName'>,
    _signal?: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<string | null> {
    const cacheKey = teamSubjectDescriptorCacheKey(team)
    return this.getOrLoadCached(this.teamSubjectDescriptorCache, cacheKey, () => fetchTeamSubjectDescriptor(this.client, team), options?.forceRefresh)
  }

  async getCurrentIterationInfo(
    team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
    signal?: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<CurrentIterationInfo | null> {
    const iterationWindow = await this.getIterationWindowInfo(team, signal, options)
    return iterationWindow.current
  }

  async getIterationWindowInfo(
    team: Pick<TeamProfile, 'orgName' | 'projectName' | 'teamName' | 'iterationPath'>,
    _signal?: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<IterationWindowInfo> {
    const cacheKey = iterationWindowCacheKey(team)
    return this.getOrLoadCached(this.currentIterationCache, cacheKey, () => fetchIterationWindowInfo(this.client, team), options?.forceRefresh)
  }

  async getUnlinkedActivePullRequestItems(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'repoName'>,
    members: TeamMember[],
    visibleWorkItems: WorkItemSummary[],
    currentIteration: CurrentIterationInfo | null,
    _signal?: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<WorkItemSummary[]> {
    const cacheKey = `${team.id}:${JSON.stringify([team.orgName.toLowerCase(), team.projectName.toLowerCase(), team.repoName.toLowerCase()])}`
    // Keep only the current repository configuration so switching back also reloads PRs.
    for (const key of this.unlinkedPullRequestItemsCache.keys()) {
      if (key !== cacheKey && key.startsWith(`${team.id}:`)) {
        this.unlinkedPullRequestItemsCache.delete(key)
      }
    }
    return this.getOrLoadCached(this.unlinkedPullRequestItemsCache, cacheKey, () => fetchUnlinkedActivePullRequestItems(
      this.client,
      team,
      members,
      visibleWorkItems,
      currentIteration,
    ), options?.forceRefresh)
  }

  async getTeamPullRequestInbox(
    team: TeamPullRequestInboxTeam,
    _signal?: AbortSignal,
    options?: { forceRefresh?: boolean },
  ): Promise<TeamPullRequestInboxResult> {
    return this.getOrLoadCached(
      this.teamPullRequestInboxCache,
      teamPullRequestInboxCacheKey(team),
      // A shared cached load must survive an individual consumer's cleanup (including StrictMode).
      () => fetchTeamPullRequestInbox(this.client, team),
      options?.forceRefresh,
    )
  }

  /** The user's own pull requests completed since `since`. Not cached: it is read fresh each time the standup notes open. */
  async getCompletedPullRequests(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    userId: string,
    since: Date,
    signal?: AbortSignal,
  ): Promise<CompletedPullRequest[]> {
    return fetchCompletedPullRequests(this.client, team, userId, since, signal)
  }

  /**
   * Reads one listed pull request fresh after an action on it and swaps it into the cached inbox, or takes it off once
   * the inbox no longer lists it. A failed read drops the cached inbox, since the action may have changed the PR.
   */
  async reloadTeamPullRequest(
    team: TeamPullRequestInboxTeam,
    pullRequest: TeamPullRequest,
    inbox: Pick<TeamPullRequestInboxResult, 'teamId' | 'currentUserId'>,
    signal?: AbortSignal,
  ): Promise<TeamPullRequest | null> {
    let row: TeamPullRequest | null
    try {
      row = await fetchTeamPullRequest(this.client, team, pullRequest, inbox, signal)
    } catch (error) {
      this.clearTeamPullRequestInbox(team.id)
      throw error
    }
    const cacheKey = teamPullRequestInboxCacheKey(team)
    patchCachedValues(this.teamPullRequestInboxCache, (result) => replaceTeamPullRequest(result, pullRequest, row), (key) => key === cacheKey)
    return row
  }

  /** Then reload the PR with reloadTeamPullRequest, which updates the cached inbox. */
  async requeueExpiredPullRequestBuild(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'teamName'>,
    pullRequest: Pick<TeamPullRequest, 'id' | 'repositoryId'>,
    evaluationId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await requeueExpiredPullRequestBuild(this.client, team, pullRequest, evaluationId, signal)
  }

  /** Then reload the PR with reloadTeamPullRequest, which updates the cached inbox. */
  async requeueFailedPullRequestBuild(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'teamName'>,
    pullRequest: Pick<TeamPullRequest, 'id' | 'repositoryId'>,
    evaluationId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await requeueFailedPullRequestBuild(this.client, team, pullRequest, evaluationId, signal)
  }

  /** Then reload the PR with reloadTeamPullRequest, which updates the cached inbox. */
  async publishDraftPullRequest(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName'>,
    pullRequest: Pick<TeamPullRequest, 'id' | 'repositoryId'>,
    signal?: AbortSignal,
  ): Promise<void> {
    await publishDraftPullRequest(this.client, team, pullRequest, signal)
  }

  async getAllowedMergeStrategies(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    pullRequest: Pick<TeamPullRequest, 'repositoryId' | 'targetBranch'>,
    signal?: AbortSignal,
  ): Promise<PullRequestMergeStrategy[]> {
    return fetchAllowedMergeStrategies(this.client, team, pullRequest, signal)
  }

  /** Then reload the PR with reloadTeamPullRequest, which updates the cached inbox. */
  async completePullRequest(
    team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName'>,
    pullRequest: Pick<TeamPullRequest, 'id' | 'repositoryId' | 'lastMergeSourceCommitId' | 'completionOptions'>,
    options: PullRequestCompletionOptions,
    signal?: AbortSignal,
  ): Promise<PullRequestCompletion> {
    return completePullRequest(this.client, team, pullRequest, options, signal)
  }

  /** Posts a comment on the PR as a new thread. It changes nothing the cached inbox shows, so no reload is needed. */
  async addPullRequestComment(
    team: Pick<TeamProfile, 'orgName' | 'projectName'>,
    pullRequest: Pick<TeamPullRequest, 'id' | 'repositoryId'>,
    content: string,
    signal?: AbortSignal,
  ): Promise<void> {
    await addPullRequestComment(this.client, team, pullRequest, content, signal)
  }

  private clearTeamPullRequestInbox(teamId: string): void {
    for (const key of this.teamPullRequestInboxCache.keys()) {
      if (key.startsWith(`${teamId}:`)) this.teamPullRequestInboxCache.delete(key)
    }
  }
}
