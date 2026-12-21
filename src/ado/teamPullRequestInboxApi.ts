import type { TeamProfile } from '../appSettings'
import { parseAssignedTo } from './identity'
import { AdoWriteError, type AdoRequestClient } from './httpClient'
import { mapWithConcurrency } from './concurrency'
import {
  resolveAuthorPullRequestActivity,
  resolveLatestPullRequestActivity,
  resolveReviewerFeedback,
  type AuthorPullRequestActivity,
  type PullRequestActivity,
  type PullRequestThreadApiResponse,
  type ReviewerFeedback,
} from './pullRequestActivity'
import { fetchProjectId, fetchPullRequestPolicies } from './policyEvaluationChecksApi'
import { resolvePullRequestApprovalCount, resolvePullRequestReviewState } from './pullRequestReview'
import type { PullRequestApiResponse, WorkItemPullRequestSummary } from './types'
import { fetchWorkItemLinkTargets, type WorkItemLinkTarget } from './workItemLinksApi'
import { fetchWorkItemIconMap } from './workItemIconsApi'
import { getIconIdForWorkItemType } from './workItemsApi'
import { fetchTeamId } from './teamSettingsApi'

type Team = Pick<TeamProfile, 'orgName' | 'projectName' | 'repoName' | 'teamName'>

type PullRequestListResponse = { value?: PullRequestApiResponse[] }
type RepositoryResponse = { id?: string; project?: { id?: string } }
type ConnectionDataResponse = { authenticatedUser?: { id?: string } }
type GraphDescriptorResponse = { value?: string }
type GraphMembershipResponse = { value?: Array<{ containerDescriptor?: string }> }
type PullRequestWorkItemsResponse = { value?: Array<{ id?: string }> }
type PullRequestThreadsResponse = { value?: PullRequestThreadApiResponse[] }
type BuildResponse = { status?: string; finishTime?: string }
type PolicyEvaluationResponse = {
  evaluationId?: string
  status?: string
  configuration?: {
    isBlocking?: boolean
    isEnabled?: boolean
    isDeleted?: boolean
    type?: { displayName?: string }
  }
  context?: { isExpired?: boolean; buildId?: number }
}

export type TeamPullRequestReviewer = {
  id: string
  displayName?: string
  uniqueName?: string
  isContainer: boolean
  vote: number
  descriptor?: string
  assignedToConfiguredTeam?: boolean
  assignedToCurrentUserGroup?: boolean
}

type LinkedWorkItem = WorkItemLinkTarget & { workItemIconUrl?: string }

/** Azure DevOps' merge types, in the order its Complete dialog lists them. */
export const PULL_REQUEST_MERGE_STRATEGIES = ['noFastForward', 'squash', 'rebase', 'rebaseMerge'] as const

export type PullRequestMergeStrategy = typeof PULL_REQUEST_MERGE_STRATEGIES[number]

export type PullRequestCompletionOptions = {
  mergeStrategy: PullRequestMergeStrategy
  deleteSourceBranch: boolean
  transitionWorkItems: boolean
}

/** `queued` when Azure DevOps accepted the completion but is still merging. */
export type PullRequestCompletion = 'completed' | 'queued'

export type TeamPullRequest = {
  id: number
  title: string
  url: string
  repositoryName: string
  repositoryId?: string
  /** Target branch without the refs/heads/ prefix. */
  targetBranch?: string
  /** Source branch without the refs/heads/ prefix. */
  sourceBranch?: string
  createdAt?: string
  author?: { id?: string; displayName?: string; uniqueName?: string; imageUrl?: string }
  isDraft: boolean
  reviewers: TeamPullRequestReviewer[]
  summary: WorkItemPullRequestSummary
  linkedWorkItems: LinkedWorkItem[]
  workItemsUnavailable: boolean
  /** The newest push, vote, comment, or publish; absent when nothing has happened since the PR opened. */
  latestActivity?: PullRequestActivity
  activityUnavailable?: boolean
  /**
   * The signed-in user's open threads or Wait for author/Reject vote on someone else's PR, and whether anything has
   * happened since. Absent when they have none, on their own PRs, or when the threads could not be loaded.
   */
  currentUserFeedback?: ReviewerFeedback
  /**
   * When the signed-in user published their own PR and last pushed to it since. Absent on others' PRs, on drafts, or
   * when the threads could not be loaded.
   */
  authorActivity?: AuthorPullRequestActivity
  /**
   * Neither the configured team nor the signed-in user is a reviewer: only the query for the user's own PRs found it,
   * so only My PRs shows it. Drafts usually land here, since publishing is what adds required reviewers.
   */
  outsideReviewQueue?: boolean
  /** Azure DevOps' trial merge of the latest push into the target; only `succeeded` can complete. */
  mergeStatus?: string
  /** The source commit that trial merge used. Completing sends it, so a newer push makes Azure DevOps refuse. */
  lastMergeSourceCommitId?: string
  /** Completion options already saved on the PR, such as by setting auto-complete. */
  completionOptions?: Partial<PullRequestCompletionOptions> & { mergeCommitMessage?: string }
}

export type TeamPullRequestInboxResult = {
  items: TeamPullRequest[]
  syncedAt: number
  /** The configured team's identity, which marks the team's own reviewer entries. */
  teamId: string
  currentUserId?: string
  groupMembershipUnavailable: boolean
  currentUserUnavailable: boolean
}

const API_VERSION = '7.1'
const GRAPH_API_VERSION = '7.1-preview.1'
const PR_PAGE_SIZE = 100
const CONCURRENCY = 8

function readId(value: unknown): string | undefined {
  if (!value || typeof value !== 'object') return undefined
  const id = (value as { id?: unknown }).id
  return typeof id === 'string' && id.trim() ? id.trim() : undefined
}

function pullRequestUrl(
  orgName: string,
  projectName: string,
  pullRequest: PullRequestApiResponse,
): string | undefined {
  const url = pullRequest._links?.web?.href
  if (url) return url
  const repositoryName = pullRequest.repository?.name?.trim()
  const pullRequestId = pullRequest.pullRequestId
  if (!repositoryName || !pullRequestId) return undefined
  return `https://dev.azure.com/${encodeURIComponent(orgName)}/${encodeURIComponent(projectName)}/_git/${encodeURIComponent(repositoryName)}/pullrequest/${pullRequestId}`
}

async function fetchConfiguredRepository(
  client: AdoRequestClient,
  team: Team,
  signal?: AbortSignal,
): Promise<{ id: string; projectId?: string }> {
  const repoName = team.repoName.trim()
  const repository = await client.request<RepositoryResponse>({
    method: 'GET',
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(repoName)}`,
    params: { 'api-version': API_VERSION },
    signal,
  })
  const id = repository.id?.trim()
  if (!id) throw new Error('Azure DevOps did not return the configured repository. Check the team repository in Settings.')
  return { id, projectId: repository.project?.id?.trim() || undefined }
}

type PullRequestSearch = { 'searchCriteria.reviewerId': string } | { 'searchCriteria.creatorId': string }

async function fetchRepositoryPullRequests(
  client: AdoRequestClient,
  team: Team,
  repositoryId: string,
  search: PullRequestSearch,
  signal?: AbortSignal,
): Promise<PullRequestApiResponse[]> {
  const all: PullRequestApiResponse[] = []
  const seenIds = new Set<number>()
  for (let skip = 0; ; skip += PR_PAGE_SIZE) {
    const response = await client.request<PullRequestListResponse>({
      method: 'GET',
      orgName: team.orgName,
      path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pullrequests`,
      params: {
        'api-version': API_VERSION,
        'searchCriteria.status': 'active',
        ...search,
        '$top': PR_PAGE_SIZE,
        '$skip': skip,
      },
      signal,
    })
    const page = response.value ?? []
    let hasNewPullRequest = false
    const uniquePage = page.filter((pullRequest) => {
      if (typeof pullRequest.pullRequestId !== 'number') return true
      if (seenIds.has(pullRequest.pullRequestId)) return false
      hasNewPullRequest = true
      seenIds.add(pullRequest.pullRequestId)
      return true
    })
    all.push(...uniquePage)
    if (page.length < PR_PAGE_SIZE) return all
    if (!hasNewPullRequest) throw new Error('Azure DevOps pull request pagination did not advance. Refresh and try again.')
  }
}

async function fetchCurrentUserId(
  client: AdoRequestClient,
  orgName: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const response = await client.request<ConnectionDataResponse>({
    method: 'GET',
    orgName,
    path: '/_apis/connectionData',
    params: { 'api-version': '7.1-preview.1', connectOptions: 1 },
    signal,
  })
  return response.authenticatedUser?.id?.trim() || undefined
}

async function fetchDescriptor(
  client: AdoRequestClient,
  orgName: string,
  storageKey: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  const response = await client.request<GraphDescriptorResponse>({
    method: 'GET',
    orgName,
    host: 'vssps.dev.azure.com',
    path: `/_apis/graph/descriptors/${encodeURIComponent(storageKey)}`,
    params: { 'api-version': GRAPH_API_VERSION },
    signal,
  })
  return response.value?.trim() || undefined
}

async function fetchUserGroupDescriptors(
  client: AdoRequestClient,
  orgName: string,
  descriptor: string,
  signal?: AbortSignal,
): Promise<Set<string>> {
  const groups = new Set<string>()
  let continuationToken: string | null = null
  for (let page = 0; page < 20; page++) {
    const response: { data: GraphMembershipResponse; continuationToken: string | null } = await client.requestPage<GraphMembershipResponse>({
      method: 'GET',
      orgName,
      host: 'vssps.dev.azure.com',
      path: `/_apis/graph/memberships/${encodeURIComponent(descriptor)}`,
      params: {
        'api-version': GRAPH_API_VERSION,
        direction: 'up',
        depth: 1,
        continuationToken: continuationToken ?? undefined,
      },
      signal,
    })
    for (const membership of response.data.value ?? []) {
      const group = membership.containerDescriptor?.trim()
      if (group) groups.add(group)
    }
    if (!response.continuationToken) return groups
    continuationToken = response.continuationToken
  }
  throw new Error('Azure DevOps returned too many membership pages to load safely.')
}

async function fetchLinkedWorkItemIds(
  client: AdoRequestClient,
  team: Team,
  pullRequest: PullRequestApiResponse,
  signal?: AbortSignal,
): Promise<{ ids: number[]; unavailable: boolean }> {
  const id = pullRequest.pullRequestId
  const repositoryId = pullRequest.repository?.id
  if (!id || !repositoryId) return { ids: [], unavailable: false }
  try {
    const response = await client.request<PullRequestWorkItemsResponse>({
      method: 'GET',
      orgName: team.orgName,
      path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pullRequests/${id}/workitems`,
      params: { 'api-version': API_VERSION },
      signal,
    })
    const ids = [...new Set((response.value ?? [])
      .map((item) => Number(item.id))
      .filter((workItemId) => Number.isSafeInteger(workItemId) && workItemId > 0))]
    return { ids, unavailable: false }
  } catch (error) {
    if (signal?.aborted) throw error
    return { ids: [], unavailable: true }
  }
}

async function fetchThreads(
  client: AdoRequestClient,
  team: Team,
  pullRequest: PullRequestApiResponse,
  signal?: AbortSignal,
): Promise<PullRequestThreadApiResponse[] | undefined> {
  const id = pullRequest.pullRequestId
  const repositoryId = pullRequest.repository?.id
  if (!id || !repositoryId) return undefined
  try {
    const response = await client.request<PullRequestThreadsResponse>({
      method: 'GET',
      orgName: team.orgName,
      path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pullRequests/${id}/threads`,
      params: { 'api-version': API_VERSION },
      signal,
    })
    return response.value ?? []
  } catch (error) {
    if (signal?.aborted) throw error
    return undefined
  }
}

function readMergeStrategy(value: unknown): PullRequestMergeStrategy | undefined {
  return PULL_REQUEST_MERGE_STRATEGIES.find((strategy) => strategy === value)
}

function readCompletionOptions(options: PullRequestApiResponse['completionOptions']): TeamPullRequest['completionOptions'] {
  if (!options) return undefined
  const mergeStrategy = readMergeStrategy(options.mergeStrategy) ?? (options.squashMerge === true ? 'squash' : undefined)
  const saved = {
    ...(mergeStrategy ? { mergeStrategy } : {}),
    ...(typeof options.deleteSourceBranch === 'boolean' ? { deleteSourceBranch: options.deleteSourceBranch } : {}),
    ...(typeof options.transitionWorkItems === 'boolean' ? { transitionWorkItems: options.transitionWorkItems } : {}),
    ...(options.mergeCommitMessage?.trim() ? { mergeCommitMessage: options.mergeCommitMessage } : {}),
  }
  return Object.keys(saved).length ? saved : undefined
}

/** What makes a reviewer entry the user's: the configured team itself, or a group the user belongs to. */
type ReviewerContext = {
  /** Lower-cased. */
  configuredTeamId: string
  /** Group reviewers' graph descriptors, by lower-cased identity. */
  descriptorById: ReadonlyMap<string, string>
  /** The user's groups' graph descriptors, lower-cased. */
  userGroups: ReadonlySet<string>
}

function mapReviewer(
  reviewer: NonNullable<PullRequestApiResponse['reviewers']>[number],
  { configuredTeamId, descriptorById, userGroups }: ReviewerContext,
): TeamPullRequestReviewer | undefined {
  const id = reviewer.id?.trim()
  if (!id) return undefined
  const descriptor = descriptorById.get(id.toLowerCase())
  return {
    id,
    displayName: reviewer.displayName,
    uniqueName: reviewer.uniqueName,
    isContainer: reviewer.isContainer === true,
    vote: typeof reviewer.vote === 'number' ? reviewer.vote : 0,
    ...(descriptor ? { descriptor } : {}),
    ...(id.toLowerCase() === configuredTeamId ? { assignedToConfiguredTeam: true } : {}),
    ...(descriptor && userGroups.has(descriptor.toLowerCase()) ? { assignedToCurrentUserGroup: true } : {}),
  }
}

/** A PR's checks, linked work item IDs, latest activity, the user's feedback, author, and reviewers. */
async function loadPullRequestDetails(
  client: AdoRequestClient,
  team: Team,
  pullRequest: PullRequestApiResponse,
  projectId: string | null,
  currentUserId: string | undefined,
  reviewerContext: ReviewerContext,
  signal?: AbortSignal,
) {
  const pullRequestId = pullRequest.pullRequestId!
  const [policies, links, threads] = await Promise.all([
    fetchPullRequestPolicies(client, team, pullRequestId, projectId, signal),
    fetchLinkedWorkItemIds(client, team, pullRequest, signal),
    fetchThreads(client, team, pullRequest, signal),
  ])
  const authorRef = pullRequest.createdBy
  const author = parseAssignedTo(authorRef)
  const authorId = readId(authorRef)
  const user = currentUserId?.toLowerCase()
  const currentUserVote = pullRequest.reviewers?.find((reviewer) =>
    reviewer.isContainer !== true && reviewer.id?.trim().toLowerCase() === user,
  )?.vote
  const feedback = threads && currentUserId && authorId?.toLowerCase() !== user
    ? resolveReviewerFeedback(
      threads,
      { id: currentUserId, vote: typeof currentUserVote === 'number' ? currentUserVote : 0 },
      authorId,
      pullRequest.creationDate,
    )
    : undefined
  const authorActivity = threads && user && authorId?.toLowerCase() === user
    ? resolveAuthorPullRequestActivity(threads, user, pullRequest)
    : undefined
  return {
    pullRequest,
    policies,
    linkedWorkItemIds: links.ids,
    workItemsUnavailable: links.unavailable,
    activity: threads ? resolveLatestPullRequestActivity(threads) : undefined,
    activityUnavailable: !threads,
    feedback: feedback && (feedback.openThreadCount || feedback.state || feedback.updatedAt || feedback.authorTurnThreadCount || feedback.mentionedAt)
      ? feedback
      : undefined,
    authorActivity: authorActivity && (authorActivity.publishedAt || authorActivity.pushedAt) ? authorActivity : undefined,
    author: author ? { ...author, ...(authorId ? { id: authorId } : {}) } : undefined,
    reviewers: (pullRequest.reviewers ?? []).flatMap((reviewer) => {
      const mapped = mapReviewer(reviewer, reviewerContext)
      return mapped ? [mapped] : []
    }),
  }
}

type PullRequestDetails = Awaited<ReturnType<typeof loadPullRequestDetails>>

type LinkedWorkItems = { targets: ReadonlyMap<number, LinkedWorkItem>; unavailable: boolean }

/** Linked work items' titles, types, and icons; unavailable when their batch could not load. */
async function fetchLinkedWorkItems(
  client: AdoRequestClient,
  orgName: string,
  ids: readonly number[],
  signal?: AbortSignal,
): Promise<LinkedWorkItems> {
  const targets = new Map<number, LinkedWorkItem>()
  if (!ids.length) return { targets, unavailable: false }
  const [found, icons] = await Promise.allSettled([
    fetchWorkItemLinkTargets(client, orgName, [...ids], signal),
    fetchWorkItemIconMap(client, orgName, signal),
  ])
  signal?.throwIfAborted()
  if (found.status === 'fulfilled') {
    for (const target of found.value) {
      // If icon metadata is unavailable, the link shows the type name instead.
      const workItemIconUrl = icons.status === 'fulfilled' ? icons.value[getIconIdForWorkItemType(target.workItemType)] : undefined
      targets.set(target.id, { ...target, workItemIconUrl })
    }
  }
  return { targets, unavailable: found.status === 'rejected' }
}

function toTeamPullRequest(
  team: Team,
  { pullRequest, policies, linkedWorkItemIds, workItemsUnavailable, activity, activityUnavailable, feedback, authorActivity, author, reviewers }: PullRequestDetails,
  workItems: LinkedWorkItems,
  inReviewQueue: boolean,
): TeamPullRequest | undefined {
  const id = pullRequest.pullRequestId!
  const url = pullRequestUrl(team.orgName, team.projectName, pullRequest)
  if (!url) return undefined
  const repositoryName = pullRequest.repository!.name!.trim()
  const completionOptions = readCompletionOptions(pullRequest.completionOptions)
  const summary: WorkItemPullRequestSummary = {
    id,
    repositoryId: pullRequest.repository!.id,
    repositoryName,
    title: pullRequest.title?.trim() || `Pull Request ${id}`,
    url,
    approvalCount: resolvePullRequestApprovalCount(pullRequest.reviewers),
    reviewState: resolvePullRequestReviewState(pullRequest.reviewers),
    status: 'active',
    ...policies,
  }
  return {
    id,
    title: summary.title,
    url,
    repositoryName,
    repositoryId: pullRequest.repository?.id,
    targetBranch: pullRequest.targetRefName?.replace(/^refs\/heads\//, '') || undefined,
    sourceBranch: pullRequest.sourceRefName?.replace(/^refs\/heads\//, '') || undefined,
    createdAt: pullRequest.creationDate,
    author,
    isDraft: pullRequest.isDraft === true,
    reviewers,
    summary,
    linkedWorkItems: linkedWorkItemIds.map((workItemId) => workItems.targets.get(workItemId) ?? { id: workItemId }),
    workItemsUnavailable: workItemsUnavailable || (workItems.unavailable && linkedWorkItemIds.length > 0),
    ...(activity ? { latestActivity: activity } : {}),
    ...(activityUnavailable ? { activityUnavailable: true } : {}),
    ...(feedback ? { currentUserFeedback: feedback } : {}),
    ...(authorActivity ? { authorActivity } : {}),
    ...(inReviewQueue ? {} : { outsideReviewQueue: true }),
    ...(pullRequest.mergeStatus ? { mergeStatus: pullRequest.mergeStatus } : {}),
    ...(pullRequest.lastMergeSourceCommit?.commitId ? { lastMergeSourceCommitId: pullRequest.lastMergeSourceCommit.commitId } : {}),
    ...(completionOptions ? { completionOptions } : {}),
  }
}

export async function fetchTeamPullRequestInbox(
  client: AdoRequestClient,
  team: Team,
  signal?: AbortSignal,
): Promise<TeamPullRequestInboxResult> {
  if (!team.repoName.trim()) throw new Error('Configure the team repository before loading pull requests.')
  if (!team.teamName.trim()) throw new Error('Configure the Azure DevOps team name before loading pull requests.')
  const [repository, teamId, currentUser] = await Promise.all([
    fetchConfiguredRepository(client, team, signal),
    fetchTeamId(client, team, signal),
    fetchCurrentUserId(client, team.orgName, signal)
      .then((id) => ({ id, unavailable: !id }))
      .catch((error: unknown) => {
        if (signal?.aborted) throw error
        return { id: undefined, unavailable: true }
      }),
  ])
  if (!teamId) throw new Error('Azure DevOps did not return the configured team identity. Check the team name in Settings.')
  const currentUserId = currentUser.id
  const reviewerIds = [...new Set([teamId, ...(currentUserId ? [currentUserId] : [])].map((id) => id.toLowerCase()))]
  const [projectId, reviewerResults, authoredPullRequests] = await Promise.all([
    repository.projectId ?? fetchProjectId(client, team.orgName, team.projectName),
    Promise.all(reviewerIds.map((reviewerId) =>
      fetchRepositoryPullRequests(client, team, repository.id, { 'searchCriteria.reviewerId': reviewerId }, signal),
    )),
    // Drafts don't get required reviewers until they're published, so the reviewer queries miss most of them.
    currentUserId
      ? fetchRepositoryPullRequests(client, team, repository.id, { 'searchCriteria.creatorId': currentUserId }, signal)
      : [],
  ])
  const isListed = (pr: PullRequestApiResponse) => pr.status?.toLowerCase() === 'active'
    && typeof pr.pullRequestId === 'number'
    && pr.repository?.id?.toLowerCase() === repository.id.toLowerCase()
    && Boolean(pr.repository.name)
  const pullRequestsById = new Map<number, PullRequestApiResponse>()
  for (const pr of reviewerResults.flat()) {
    if (isListed(pr)) pullRequestsById.set(pr.pullRequestId!, pr)
  }
  const reviewQueueIds = new Set(pullRequestsById.keys())
  for (const pr of authoredPullRequests) {
    if (isListed(pr) && !pullRequestsById.has(pr.pullRequestId!)) pullRequestsById.set(pr.pullRequestId!, pr)
  }
  const validPullRequests = [...pullRequestsById.values()]
  const configuredTeamId = teamId.toLowerCase()
  // Group membership only matters for To review, which never includes the user's own PRs outside the review queue.
  const otherGroupReviewerIds = [...new Set(validPullRequests.filter((pr) => reviewQueueIds.has(pr.pullRequestId!)).flatMap((pr) =>
    (pr.reviewers ?? []).filter((reviewer) => reviewer.isContainer === true)
      .map((reviewer) => reviewer.id?.trim().toLowerCase())
      .filter((id): id is string => Boolean(id) && id !== configuredTeamId),
  ))]
  let groupMembershipUnavailable = false
  const userGroups = new Set<string>()
  if (currentUserId && otherGroupReviewerIds.length) {
    try {
      const userDescriptor = await fetchDescriptor(client, team.orgName, currentUserId, signal)
      if (!userDescriptor) {
        groupMembershipUnavailable = true
      } else {
        for (const group of await fetchUserGroupDescriptors(client, team.orgName, userDescriptor, signal)) {
          userGroups.add(group.toLowerCase())
        }
      }
    } catch (error) {
      if (signal?.aborted) throw error
      groupMembershipUnavailable = true
    }
  }

  const descriptorResults = await mapWithConcurrency(userGroups.size ? otherGroupReviewerIds : [], CONCURRENCY, async (id) => {
    try {
      const descriptor = await fetchDescriptor(client, team.orgName, id, signal)
      if (!descriptor) groupMembershipUnavailable = true
      return [id, descriptor] as const
    } catch (error) {
      if (signal?.aborted) throw error
      groupMembershipUnavailable = true
      return [id.toLowerCase(), undefined] as const
    }
  })
  const descriptorById = new Map(descriptorResults.flatMap(([id, descriptor]) =>
    descriptor ? [[id, descriptor] as const] : [],
  ))

  const reviewerContext: ReviewerContext = { configuredTeamId, descriptorById, userGroups }
  const details = await mapWithConcurrency(validPullRequests, CONCURRENCY, (pullRequest) =>
    loadPullRequestDetails(client, team, pullRequest, projectId, currentUserId, reviewerContext, signal))
  const workItems = await fetchLinkedWorkItems(
    client,
    team.orgName,
    [...new Set(details.flatMap((row) => row.linkedWorkItemIds))],
    signal,
  )

  return {
    items: details.flatMap((row) => {
      const item = toTeamPullRequest(team, row, workItems, reviewQueueIds.has(row.pullRequest.pullRequestId!))
      return item ? [item] : []
    }),
    teamId,
    currentUserId,
    syncedAt: Date.now(),
    currentUserUnavailable: currentUser.unavailable,
    groupMembershipUnavailable,
  }
}

/**
 * A listed PR read fresh from Azure DevOps, as the inbox would list it now, or null once the inbox would leave it out:
 * completed, abandoned, or no longer the configured team's or the user's to review, nor the user's own. The user's group
 * memberships carry over from the listed row instead of being read again: only publishing adds reviewers, and only to
 * the user's own PR, which To review never shows.
 */
export async function fetchTeamPullRequest(
  client: AdoRequestClient,
  team: Team,
  listed: TeamPullRequest,
  inbox: Pick<TeamPullRequestInboxResult, 'teamId' | 'currentUserId'>,
  signal?: AbortSignal,
): Promise<TeamPullRequest | null> {
  const repositoryId = listed.repositoryId
  if (!repositoryId) throw new Error('Azure DevOps did not return this PR\'s repository. Refresh and try again.')
  const pullRequest = await client.request<PullRequestApiResponse>({
    method: 'GET',
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pullrequests/${listed.id}`,
    params: { 'api-version': API_VERSION },
    signal,
  })
  const user = inbox.currentUserId?.toLowerCase()
  const reviewerIds = new Set((pullRequest.reviewers ?? []).map((reviewer) => reviewer.id?.trim().toLowerCase()))
  const inReviewQueue = reviewerIds.has(inbox.teamId.toLowerCase()) || (user !== undefined && reviewerIds.has(user))
  const own = user !== undefined && readId(pullRequest.createdBy)?.toLowerCase() === user
  if (pullRequest.status?.toLowerCase() !== 'active'
    || pullRequest.pullRequestId !== listed.id
    || pullRequest.repository?.id?.toLowerCase() !== repositoryId.toLowerCase()
    || !pullRequest.repository.name
    || (!inReviewQueue && !own)) return null

  const groups = listed.reviewers.filter((reviewer): reviewer is TeamPullRequestReviewer & { descriptor: string } => Boolean(reviewer.descriptor))
  const reviewerContext: ReviewerContext = {
    configuredTeamId: inbox.teamId.toLowerCase(),
    descriptorById: new Map(groups.map((reviewer) => [reviewer.id.toLowerCase(), reviewer.descriptor])),
    userGroups: new Set(groups.filter((reviewer) => reviewer.assignedToCurrentUserGroup).map((reviewer) => reviewer.descriptor.toLowerCase())),
  }
  const projectId = pullRequest.repository.project?.id?.trim() || await fetchProjectId(client, team.orgName, team.projectName)
  const details = await loadPullRequestDetails(client, team, pullRequest, projectId, inbox.currentUserId, reviewerContext, signal)
  const workItems = await fetchLinkedWorkItems(client, team.orgName, details.linkedWorkItemIds, signal)
  return toTeamPullRequest(team, details, workItems, inReviewQueue) ?? null
}

/** Whether both are the same PR. Repository IDs tell apart PRs that share an ID in different repositories. */
function isSamePullRequest(left: Pick<TeamPullRequest, 'id' | 'repositoryId'>, right: Pick<TeamPullRequest, 'id' | 'repositoryId'>): boolean {
  return left.id === right.id && (left.repositoryId?.toLowerCase() ?? '') === (right.repositoryId?.toLowerCase() ?? '')
}

/** The inbox with the PR's row swapped for its reloaded one, or without it once null; the same inbox when it doesn't list the PR. */
export function replaceTeamPullRequest(
  inbox: TeamPullRequestInboxResult,
  listed: Pick<TeamPullRequest, 'id' | 'repositoryId'>,
  row: TeamPullRequest | null,
): TeamPullRequestInboxResult {
  if (!inbox.items.some((item) => isSamePullRequest(item, listed))) return inbox
  return { ...inbox, items: inbox.items.flatMap((item) => (isSamePullRequest(item, listed) ? (row ? [row] : []) : [item])) }
}

type RequeueReason = 'expired' | 'failed'

/** Whether the evaluation is still the kind of check that was offered for queueing again. */
function isRequeueable(evaluation: PolicyEvaluationResponse, reason: RequeueReason): boolean {
  const status = evaluation.status?.trim().toLowerCase() ?? ''
  return reason === 'expired'
    ? evaluation.context?.isExpired === true && ['queued', 'approved', 'rejected', 'broken'].includes(status)
    : ['rejected', 'broken'].includes(status)
}

async function requeueBuildEvaluation(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  pullRequest: Pick<TeamPullRequest, 'id' | 'repositoryId'>,
  evaluationId: string,
  reason: RequeueReason,
  signal?: AbortSignal,
): Promise<void> {
  const evaluation = await client.request<PolicyEvaluationResponse>({
    method: 'GET',
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/policy/evaluations/${encodeURIComponent(evaluationId)}`,
    params: { 'api-version': '7.1-preview.1' },
    signal,
  })
  if (evaluation.configuration?.type?.displayName?.trim().toLowerCase() !== 'build'
    || evaluation.configuration.isBlocking !== true
    || evaluation.configuration.isEnabled !== true
    || evaluation.configuration.isDeleted === true
    || typeof evaluation.context?.buildId !== 'number'
    || !isRequeueable(evaluation, reason)
    || !pullRequest.repositoryId) {
    throw new Error(`This validation is no longer ${reason === 'expired' ? 'an expired' : 'a failed'}, required build check. Refresh the PR before trying again.`)
  }

  const build = await client.request<BuildResponse>({
    method: 'GET',
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/build/builds/${evaluation.context.buildId}`,
    params: { 'api-version': API_VERSION },
    signal,
  })
  if (build.status?.toLowerCase() !== 'completed' || !build.finishTime) {
    throw new Error(`This validation is still queued or running. It was not ${reason === 'expired' ? 'queued' : 'run'} again.`)
  }

  try {
    await client.request({
      method: 'PATCH',
      orgName: team.orgName,
      path: `/${encodeURIComponent(team.projectName)}/_apis/policy/evaluations/${encodeURIComponent(evaluationId)}`,
      params: { 'api-version': '7.1-preview.1' },
      body: { status: 'queued' },
      contentType: 'application/json',
      signal,
    })
  } catch (error) {
    if (error instanceof AdoWriteError) throw error.as('requeue')
    throw error
  }
}

export async function requeueExpiredPullRequestBuild(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  pullRequest: Pick<TeamPullRequest, 'id' | 'repositoryId'>,
  evaluationId: string,
  signal?: AbortSignal,
): Promise<void> {
  await requeueBuildEvaluation(client, team, pullRequest, evaluationId, 'expired', signal)
}

/** Runs a required build validation again after it failed, once its build has finished. */
export async function requeueFailedPullRequestBuild(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  pullRequest: Pick<TeamPullRequest, 'id' | 'repositoryId'>,
  evaluationId: string,
  signal?: AbortSignal,
): Promise<void> {
  await requeueBuildEvaluation(client, team, pullRequest, evaluationId, 'failed', signal)
}

/** Azure DevOps' Publish: adds required reviewers, evaluates policies, and opens voting. */
export async function publishDraftPullRequest(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  pullRequest: Pick<TeamPullRequest, 'id' | 'repositoryId'>,
  signal?: AbortSignal,
): Promise<void> {
  if (!pullRequest.repositoryId) throw new Error('Azure DevOps did not return this PR\'s repository. Refresh and try again.')
  let updated: PullRequestApiResponse | undefined
  try {
    updated = await client.request<PullRequestApiResponse>({
      method: 'PATCH',
      orgName: team.orgName,
      path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(pullRequest.repositoryId)}/pullrequests/${pullRequest.id}`,
      params: { 'api-version': API_VERSION },
      body: { isDraft: false },
      contentType: 'application/json',
      signal,
    })
  } catch (error) {
    if (error instanceof AdoWriteError) throw error.as('publish')
    throw error
  }
  if (updated?.isDraft === true) {
    throw new Error('Azure DevOps kept this pull request as a draft. Publish it in Azure DevOps instead.')
  }
}

/** Azure DevOps' "Limit merge types" branch policy. */
const MERGE_STRATEGY_POLICY_TYPE_ID = 'fa4e907d-c16b-4a4c-9dfa-4916e5d171ab'

const MERGE_STRATEGY_SETTINGS = {
  noFastForward: 'allowNoFastForward',
  squash: 'allowSquash',
  rebase: 'allowRebase',
  rebaseMerge: 'allowRebaseMerge',
} as const satisfies Record<PullRequestMergeStrategy, string>

type MergeStrategyPolicySettings = Partial<Record<typeof MERGE_STRATEGY_SETTINGS[PullRequestMergeStrategy] | 'useSquashMerge', unknown>>

type MergeStrategyPolicyResponse = {
  value?: Array<{ isEnabled?: boolean; isBlocking?: boolean; isDeleted?: boolean; settings?: MergeStrategyPolicySettings }>
}

function permittedMergeStrategies(settings: MergeStrategyPolicySettings): readonly PullRequestMergeStrategy[] {
  if (PULL_REQUEST_MERGE_STRATEGIES.some((strategy) => typeof settings[MERGE_STRATEGY_SETTINGS[strategy]] === 'boolean')) {
    return PULL_REQUEST_MERGE_STRATEGIES.filter((strategy) => settings[MERGE_STRATEGY_SETTINGS[strategy]] === true)
  }
  // The policy's original form only had "require squash merge".
  return settings.useSquashMerge === true ? ['squash'] : PULL_REQUEST_MERGE_STRATEGIES
}

/** The merge types the target branch's required "Limit merge types" policies allow, in Azure DevOps' order. */
export async function fetchAllowedMergeStrategies(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  pullRequest: Pick<TeamPullRequest, 'repositoryId' | 'targetBranch'>,
  signal?: AbortSignal,
): Promise<PullRequestMergeStrategy[]> {
  if (!pullRequest.repositoryId || !pullRequest.targetBranch) {
    throw new Error('Azure DevOps did not return this PR\'s target branch. Refresh and try again.')
  }
  const response = await client.request<MergeStrategyPolicyResponse>({
    method: 'GET',
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/git/policy/configurations`,
    params: {
      'api-version': API_VERSION,
      repositoryId: pullRequest.repositoryId,
      refName: pullRequest.targetBranch.startsWith('refs/') ? pullRequest.targetBranch : `refs/heads/${pullRequest.targetBranch}`,
      policyType: MERGE_STRATEGY_POLICY_TYPE_ID,
    },
    signal,
  })
  let allowed: PullRequestMergeStrategy[] = [...PULL_REQUEST_MERGE_STRATEGIES]
  for (const policy of response.value ?? []) {
    if (policy.isEnabled === false || policy.isBlocking === false || policy.isDeleted === true) continue
    const permitted = permittedMergeStrategies(policy.settings ?? {})
    allowed = allowed.filter((strategy) => permitted.includes(strategy))
  }
  if (!allowed.length) throw new Error('The target branch\'s policies allow no merge type. Complete this PR in Azure DevOps.')
  return allowed
}

/**
 * Azure DevOps' Complete: merges the PR with the given options, unless a newer push, a merge conflict, or a policy
 * blocks it. Azure DevOps may accept the completion and finish merging shortly after.
 */
export async function completePullRequest(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  pullRequest: Pick<TeamPullRequest, 'id' | 'repositoryId' | 'lastMergeSourceCommitId' | 'completionOptions'>,
  options: PullRequestCompletionOptions,
  signal?: AbortSignal,
): Promise<PullRequestCompletion> {
  if (!pullRequest.repositoryId) throw new Error('Azure DevOps did not return this PR\'s repository. Refresh and try again.')
  if (!pullRequest.lastMergeSourceCommitId) {
    throw new Error('Azure DevOps has not finished merging this PR\'s latest push. Refresh and try again.')
  }
  const mergeCommitMessage = pullRequest.completionOptions?.mergeCommitMessage
  let updated: PullRequestApiResponse | undefined
  try {
    updated = await client.request<PullRequestApiResponse>({
      method: 'PATCH',
      orgName: team.orgName,
      path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(pullRequest.repositoryId)}/pullrequests/${pullRequest.id}`,
      params: { 'api-version': API_VERSION },
      body: {
        status: 'completed',
        lastMergeSourceCommit: { commitId: pullRequest.lastMergeSourceCommitId },
        completionOptions: {
          mergeStrategy: options.mergeStrategy,
          deleteSourceBranch: options.deleteSourceBranch,
          transitionWorkItems: options.transitionWorkItems,
          ...(mergeCommitMessage ? { mergeCommitMessage } : {}),
        },
      },
      contentType: 'application/json',
      signal,
    })
  } catch (error) {
    if (error instanceof AdoWriteError) throw error.as('complete')
    throw error
  }
  const status = updated?.status?.toLowerCase()
  if (status === 'completed') return 'completed'
  if (status === 'active' && updated?.completionQueueTime) return 'queued'
  const reason = updated?.mergeFailureMessage?.trim()
  throw new Error(reason
    ? `Azure DevOps could not complete PR ${pullRequest.id}: ${reason}`
    : `Azure DevOps did not complete PR ${pullRequest.id}. Check it in Azure DevOps.`)
}

/**
 * Posts a comment as a new thread on the PR, as the signed-in user. Mentions in the content are written the way Azure
 * DevOps stores them, `@<identity ID>`.
 */
export async function addPullRequestComment(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  pullRequest: Pick<TeamPullRequest, 'id' | 'repositoryId'>,
  content: string,
  signal?: AbortSignal,
): Promise<void> {
  if (!pullRequest.repositoryId) throw new Error('Azure DevOps did not return this PR\'s repository. Refresh and try again.')
  const text = content.trim()
  if (!text) throw new Error('Write a comment before posting it.')
  try {
    await client.request<unknown>({
      method: 'POST',
      orgName: team.orgName,
      path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(pullRequest.repositoryId)}/pullrequests/${pullRequest.id}/threads`,
      params: { 'api-version': API_VERSION },
      // The same thread a person starts by typing a comment, so it behaves like one.
      body: { comments: [{ parentCommentId: 0, content: text, commentType: 'text' }], status: 'active' },
      contentType: 'application/json',
      signal,
    })
  } catch (error) {
    if (error instanceof AdoWriteError) throw error.as('comment')
    throw error
  }
}
