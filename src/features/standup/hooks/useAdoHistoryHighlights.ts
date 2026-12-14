import { useEffect, useMemo, useState } from 'react'
import type { AdoQueryEngine, WorkItemSummary } from '../../../ado/queryEngine'
import { isUsableHistoryTimestamp, resolveUpdateTimestamp, toTimestamp } from '../../../ado/workItemHistoryTimeline'
import { parsePullRequestArtifactLink } from '../../../ado/adoShared'
import { parseAssignedTo } from '../../../ado/identity'
import {
  getRelevantTagRuleSignature,
  resolveStatusFromStateAndTags,
  type TagRule,
} from '../../../ado/workItemStatus'
import type { CardHighlightOptions } from '../utils/cardHighlightOptions'
import { DEFAULT_CARD_HIGHLIGHT_OPTIONS } from '../utils/cardHighlightOptions'
import { isSameData } from '../utils/sameData'
import { getAssignmentChangeReason } from '../utils/assignmentChange'

export type ChangeHighlightState = 'new' | 'stale' | 'none'

/** What last changed on a card and how long it has been idle, for the Development board. */
export type CardChangeDetail = {
  /** Plain-language summary of the latest tracked change, such as "Moved to Done". */
  reason?: string
  changedAt?: string
  /** Who made the latest tracked change, as a unique name or display name; absent when ADO didn't say. */
  changedBy?: string
  /**
   * The latest change to the work item itself. Unlike reason, changedAt and changedBy, it is never replaced by a
   * newer PR vote, so it only names something somebody did to the item.
   */
  itemReason?: string
  itemChangedAt?: string
  itemChangedBy?: string
  /** Whole days since the latest tracked change, or since the item's first revision when nothing is tracked. */
  idleDays: number
  /** 0-4, one step per quarter of the stale threshold; 4 means the card is stale. */
  agingLevel: number
}

export type AdoHistoryHighlights = {
  highlightsByItemId: Record<number, ChangeHighlightState>
  changeDetailsByItemId: Record<number, CardChangeDetail>
}

type HighlightResult = {
  state: ChangeHighlightState
  trackedAt?: string
  /** A primitive on purpose: results are compared with isSameData at depth 2. */
  trackedBy?: string
  baselineAt?: string
  reason?: string
  /** The work item's own latest change before any PR vote is considered; primitives for the same reason as trackedBy. */
  itemTrackedAt?: string
  itemTrackedBy?: string
  itemReason?: string
  justification: string
}

type VoteMoment = {
  at: string
  vote?: number
  by?: string
}

type UseAdoHistoryHighlightsArgs = {
  adoQueryEngine: AdoQueryEngine | null
  team: {
    orgName: string
    projectName: string
    repoName: string
  }
  tagRules: TagRule[]
  workItems: WorkItemSummary[]
  cardHighlightOptions?: CardHighlightOptions
}

type PullRequestThread = {
  publishedDate?: string
  properties?: Record<string, { $value?: unknown }>
  comments?: Array<{ author?: unknown }>
}

type PullRequestThreadsResponse = {
  value?: PullRequestThread[]
}

type PullRequestDetailsResponse = {
  creationDate?: string
  isDraft?: boolean
}

type PullRequestDetailsLookup = Map<string, Promise<PullRequestDetailsResponse | null>>

// Highlights recompute whenever the cards or tag rules change. A card's PR votes are kept with the PR it holds, and
// attached-PR details with the card's history, so a recompute reuses them, while a reloaded card or history brings new
// objects that fetch again. The requests omit the run's abort signal because later runs share them.
const voteMomentsByPullRequest = new WeakMap<object, Promise<VoteMoment[]>>()
const pullRequestDetailsByHistory = new WeakMap<object, PullRequestDetailsLookup>()

const DAY_MS = 24 * 60 * 60 * 1000

function parseAssignedIdentityKey(value: unknown): string {
  const identity = parseAssignedTo(value)
  return identity?.uniqueName?.trim() || identity?.displayName?.trim() || ''
}

function getThreadType(thread: PullRequestThread): string {
  const value = thread.properties?.CodeReviewThreadType?.$value
  return typeof value === 'string' ? value : ''
}

function getVoteUpdateMoments(threads: PullRequestThread[]): VoteMoment[] {
  const now = Date.now()

  return threads
    .filter((thread) => getThreadType(thread) === 'VoteUpdate')
    .filter((thread): thread is PullRequestThread & { publishedDate: string } => isUsableHistoryTimestamp(thread.publishedDate, now))
    .map((thread) => {
      const vote = Number(thread.properties?.CodeReviewVoteResult?.$value)
      // The system comment on a vote thread is authored by the reviewer who voted.
      const by = parseAssignedIdentityKey(thread.comments?.[0]?.author)
      return { at: thread.publishedDate, vote: Number.isFinite(vote) ? vote : undefined, ...(by ? { by } : {}) }
    })
}

function getLatestVote(moments: VoteMoment[]): VoteMoment | undefined {
  return moments
    .map((moment) => ({ moment, timestamp: toTimestamp(moment.at) ?? 0 }))
    .sort((left, right) => right.timestamp - left.timestamp)[0]?.moment
}

const VOTE_DESCRIPTIONS: Record<number, string> = {
  10: 'approved',
  5: 'approved with suggestions',
  0: 'vote reset',
  [-5]: 'waiting for author',
  [-10]: 'rejected',
}

function describeVote(vote: number | undefined): string {
  return (vote === undefined ? undefined : VOTE_DESCRIPTIONS[vote]) ?? 'review vote'
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

/** Picks the single most useful summary when one revision changes several tracked things. */
function describeTrackedUpdate(change: {
  stateChanged: boolean
  state: string
  columnChanged: boolean
  column: string
  assignmentChange?: string
  linkedPullRequestId?: number
  tagsChanged: boolean
}): string {
  if (change.stateChanged && change.state) {
    return `Moved to ${change.state}`
  }
  if (change.columnChanged) {
    return `Moved to ${change.column}`
  }
  if (change.assignmentChange) {
    return change.assignmentChange
  }
  if (change.linkedPullRequestId !== undefined) {
    return `PR ${change.linkedPullRequestId} linked`
  }
  return change.tagsChanged ? 'Tags changed' : 'Updated'
}

/** Days-idle measure behind the aging dots; reaches 4 exactly when getHighlightState would call the card stale. */
export function getCardChangeDetail(
  result: Pick<HighlightResult, 'trackedAt' | 'trackedBy' | 'baselineAt' | 'reason' | 'itemTrackedAt' | 'itemTrackedBy' | 'itemReason'> | undefined,
  now: number,
  options: CardHighlightOptions = DEFAULT_CARD_HIGHLIGHT_OPTIONS,
): CardChangeDetail {
  const idleFrom = toTimestamp(result?.trackedAt) ?? toTimestamp(result?.baselineAt)
  const idleMs = idleFrom === null ? 0 : Math.max(now - idleFrom, 0)
  const staleWindowMs = Math.max(options.staleDays, 1) * DAY_MS

  return {
    reason: result?.trackedAt ? result.reason : undefined,
    changedAt: result?.trackedAt,
    ...(result?.trackedAt && result.trackedBy ? { changedBy: result.trackedBy } : {}),
    ...(result?.itemTrackedAt && result.itemReason
      ? {
          itemReason: result.itemReason,
          itemChangedAt: result.itemTrackedAt,
          ...(result.itemTrackedBy ? { itemChangedBy: result.itemTrackedBy } : {}),
        }
      : {}),
    idleDays: Math.floor(idleMs / DAY_MS),
    agingLevel: Math.min(4, Math.floor((idleMs / staleWindowMs) * 4)),
  }
}

export function getHighlightState(
  referenceAt: string | undefined,
  baselineAt: string | undefined,
  now: number,
  options: CardHighlightOptions = DEFAULT_CARD_HIGHLIGHT_OPTIONS,
): ChangeHighlightState {
  const freshWindowMs = Math.max(options.freshDays, 1) * DAY_MS
  const staleWindowMs = Math.max(options.staleDays, 1) * DAY_MS

  const trackedAt = toTimestamp(referenceAt)
  if (trackedAt !== null) {
    if (trackedAt >= now - freshWindowMs && trackedAt <= now) {
      return 'new'
    }

    const ageMs = Math.max(now - trackedAt, 0)
    if (ageMs >= staleWindowMs) {
      return 'stale'
    }

    return 'none'
  }

  const baseline = toTimestamp(baselineAt)
  if (baseline !== null && Math.max(now - baseline, 0) >= staleWindowMs) {
    return 'stale'
  }

  return 'none'
}

async function fetchPullRequestDetails(
  adoQueryEngine: AdoQueryEngine,
  team: UseAdoHistoryHighlightsArgs['team'],
  repositoryId: string,
  pullRequestId: number,
  history: object,
  lookup: PullRequestDetailsLookup,
): Promise<PullRequestDetailsResponse | null> {
  const cacheKey = JSON.stringify([team.orgName, team.projectName, repositoryId, pullRequestId])
  let historyLookup = pullRequestDetailsByHistory.get(history)
  if (!historyLookup) {
    historyLookup = new Map()
    pullRequestDetailsByHistory.set(history, historyLookup)
  }
  const kept = historyLookup.get(cacheKey) ?? lookup.get(cacheKey)
  if (kept) {
    historyLookup.set(cacheKey, kept)
    const details = await kept
    if (!details && historyLookup.get(cacheKey) === kept) {
      historyLookup.delete(cacheKey)
    }
    return details
  }

  const request = lookup.get(cacheKey) ?? adoQueryEngine.request<PullRequestDetailsResponse>({
    method: 'GET',
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pullRequests/${pullRequestId}`,
    params: {
      'api-version': '7.1',
    },
  }).catch(() => null)
  lookup.set(cacheKey, request)
  historyLookup.set(cacheKey, request)
  const details = await request
  if (!details && historyLookup.get(cacheKey) === request) {
    historyLookup.delete(cacheKey)
  }
  return details
}

function fetchPullRequestVoteMoments(
  adoQueryEngine: AdoQueryEngine,
  team: UseAdoHistoryHighlightsArgs['team'],
  pullRequest: { id: number; repositoryId?: string } | undefined,
): Promise<VoteMoment[]> {
  const repositoryId = pullRequest?.repositoryId
  if (!pullRequest || !repositoryId) {
    return Promise.resolve([])
  }

  const kept = voteMomentsByPullRequest.get(pullRequest)
  if (kept) {
    return kept
  }

  const moments = adoQueryEngine.request<PullRequestThreadsResponse>({
    method: 'GET',
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/git/repositories/${encodeURIComponent(repositoryId)}/pullRequests/${pullRequest.id}/threads`,
    params: {
      'api-version': '7.1',
    },
  })
    .then((response) => getVoteUpdateMoments(response.value ?? []))
    .catch(() => {
      voteMomentsByPullRequest.delete(pullRequest)
      return []
    })
  voteMomentsByPullRequest.set(pullRequest, moments)
  return moments
}

async function computeWorkItemHighlight(
  adoQueryEngine: AdoQueryEngine,
  team: UseAdoHistoryHighlightsArgs['team'],
  tagRules: TagRule[],
  item: WorkItemSummary,
  signal: AbortSignal,
  pullRequestDetailsLookup: PullRequestDetailsLookup,
  cardHighlightOptions: CardHighlightOptions = DEFAULT_CARD_HIGHLIGHT_OPTIONS,
): Promise<HighlightResult> {
  const now = Date.now()
  const itemUpdates = await adoQueryEngine.getWorkItemUpdates(team, item.id, signal)

  const updates = [...itemUpdates].sort((left, right) => {
    const leftAt = toTimestamp(resolveUpdateTimestamp(left, now)) ?? 0
    const rightAt = toTimestamp(resolveUpdateTimestamp(right, now)) ?? 0
    return leftAt - rightAt
  })

  const baselineAt = updates.map((update) => resolveUpdateTimestamp(update, now)).find((value) => Boolean(value)) ?? item.recentActivityAt
  let currentState = ''
  let currentTags = ''
  let currentAssignee = ''
  let lastTrackedChangeAt: string | undefined
  let lastTrackedReason: string | undefined
  let lastTrackedBy: string | undefined
  const reasons: string[] = []
  const earliestPullRequestAttachmentById = new Map<number, { repositoryId: string; attachedAt: string }>()

  for (const update of updates) {
    const updateTimestamp = resolveUpdateTimestamp(update, now)
    if (!updateTimestamp) {
      continue
    }

    for (const relation of update.relations?.added ?? []) {
      if (relation.rel !== 'ArtifactLink' || typeof relation.url !== 'string') {
        continue
      }

      const parsed = parsePullRequestArtifactLink(relation.url)
      if (!parsed) {
        continue
      }

      const existing = earliestPullRequestAttachmentById.get(parsed.pullRequestId)
      if (!existing || (toTimestamp(updateTimestamp) ?? 0) < (toTimestamp(existing.attachedAt) ?? Number.POSITIVE_INFINITY)) {
        earliestPullRequestAttachmentById.set(parsed.pullRequestId, {
          repositoryId: parsed.repositoryId,
          attachedAt: updateTimestamp,
        })
      }
    }
  }

  for (const [index, update] of updates.entries()) {
    const updateTimestamp = resolveUpdateTimestamp(update, now)
    if (!updateTimestamp) {
      continue
    }

    const fields = update.fields ?? {}
    const beforeState = currentState
    const beforeTags = currentTags
    const assignment = fields['System.AssignedTo']
    const beforeAssignee = assignment && Object.hasOwn(assignment, 'oldValue')
      ? parseAssignedIdentityKey(assignment.oldValue)
      : currentAssignee
    const beforeColumn = resolveStatusFromStateAndTags(beforeState, beforeTags, tagRules)
    const beforeRelevantTags = getRelevantTagRuleSignature(beforeTags, tagRules)

    if (Object.hasOwn(fields, 'System.State')) {
      const value = fields['System.State']?.newValue
      currentState = typeof value === 'string' ? value : currentState
    }

    if (Object.hasOwn(fields, 'System.Tags')) {
      const value = fields['System.Tags']?.newValue
      currentTags = typeof value === 'string' ? value : ''
    }

    if (Object.hasOwn(fields, 'System.AssignedTo')) {
      currentAssignee = parseAssignedIdentityKey(fields['System.AssignedTo']?.newValue)
    }

    if (index === 0) {
      continue
    }

    const afterColumn = resolveStatusFromStateAndTags(currentState, currentTags, tagRules)
    const afterRelevantTags = getRelevantTagRuleSignature(currentTags, tagRules)
    const updateReasons: string[] = []
    let linkedPullRequestId: number | undefined

    if (beforeState !== currentState) {
      updateReasons.push(`state: ${beforeState || '(empty)'} -> ${currentState || '(empty)'}`)
    }

    if (beforeAssignee !== currentAssignee) {
      updateReasons.push(`assignee: ${beforeAssignee || '(empty)'} -> ${currentAssignee || '(empty)'}`)
    }

    if (beforeRelevantTags !== afterRelevantTags) {
      updateReasons.push(`relevant tags: ${beforeRelevantTags || '(none)'} -> ${afterRelevantTags || '(none)'}`)
    }

    if (beforeColumn !== afterColumn) {
      updateReasons.push(`column: ${beforeColumn} -> ${afterColumn}`)
    }

    for (const relation of update.relations?.added ?? []) {
      if (relation.rel !== 'ArtifactLink' || typeof relation.url !== 'string') {
        continue
      }

      const parsed = parsePullRequestArtifactLink(relation.url)
      if (!parsed) {
        continue
      }

      const earliestAttachment = earliestPullRequestAttachmentById.get(parsed.pullRequestId)
      if (!earliestAttachment || earliestAttachment.attachedAt !== updateTimestamp) {
        continue
      }

      const details = await fetchPullRequestDetails(
        adoQueryEngine,
        team,
        earliestAttachment.repositoryId,
        parsed.pullRequestId,
        itemUpdates,
        pullRequestDetailsLookup,
      )

      if (details?.isDraft === true) {
        continue
      }

      const createdAt = details?.creationDate
      linkedPullRequestId ??= parsed.pullRequestId
      updateReasons.push(
        createdAt
          ? `non-draft PR attached: ${parsed.pullRequestId} (first linked ${updateTimestamp}, PR created ${createdAt})`
          : `non-draft PR attached: ${parsed.pullRequestId}`,
      )
    }

    if (updateReasons.length > 0) {
      lastTrackedChangeAt = updateTimestamp
      lastTrackedBy = parseAssignedIdentityKey(update.revisedBy) || undefined
      lastTrackedReason = describeTrackedUpdate({
        stateChanged: beforeState !== currentState,
        state: currentState,
        columnChanged: beforeColumn !== afterColumn,
        column: afterColumn,
        assignmentChange: beforeAssignee !== currentAssignee
          ? getAssignmentChangeReason(beforeAssignee, currentAssignee)
          : undefined,
        linkedPullRequestId,
        tagsChanged: beforeRelevantTags !== afterRelevantTags,
      })
      reasons.push(`${updateTimestamp}: ${updateReasons.join('; ')}`)
    }
  }

  const pullRequestVoteReasons: string[] = []
  let lastVoteChangeAt = lastTrackedChangeAt
  let lastChangeReason = lastTrackedReason
  let lastChangeBy = lastTrackedBy

  for (const pullRequest of item.activePullRequests ?? []) {
    const voteMoments = await fetchPullRequestVoteMoments(adoQueryEngine, team, pullRequest)

    const latestVote = getLatestVote(voteMoments)

    if (!latestVote?.at) {
      continue
    }

    if ((toTimestamp(latestVote.at) ?? 0) > (toTimestamp(lastVoteChangeAt) ?? 0)) {
      lastVoteChangeAt = latestVote.at
      lastChangeReason = `PR ${pullRequest.id} ${describeVote(latestVote.vote)}`
      lastChangeBy = latestVote.by
    }

    pullRequestVoteReasons.push(`PR ${pullRequest.id} latest vote update at ${latestVote.at}`)
  }

  const trackedAt = lastVoteChangeAt
  const state = getHighlightState(trackedAt, baselineAt, now, cardHighlightOptions)

  return {
    state,
    trackedAt,
    ...(trackedAt && lastChangeBy ? { trackedBy: lastChangeBy } : {}),
    baselineAt,
    reason: lastChangeReason,
    ...(lastTrackedChangeAt && lastTrackedReason
      ? {
          itemTrackedAt: lastTrackedChangeAt,
          itemReason: lastTrackedReason,
          ...(lastTrackedBy ? { itemTrackedBy: lastTrackedBy } : {}),
        }
      : {}),
    justification:
      reasons.length > 0 || pullRequestVoteReasons.length > 0
        ? [...reasons, ...pullRequestVoteReasons].join(' | ')
        : 'No tracked work item or active PR vote changes found in ADO history.',
  }
}

async function computePullRequestHighlight(
  adoQueryEngine: AdoQueryEngine,
  team: UseAdoHistoryHighlightsArgs['team'],
  item: WorkItemSummary,
  cardHighlightOptions: CardHighlightOptions = DEFAULT_CARD_HIGHLIGHT_OPTIONS,
): Promise<HighlightResult> {
  const pullRequest = item.pullRequest
  const baselineAt = item.recentActivityAt
  const voteMoments = await fetchPullRequestVoteMoments(adoQueryEngine, team, pullRequest)

  const latestVote = getLatestVote(voteMoments)

  const state = getHighlightState(latestVote?.at, baselineAt, Date.now(), cardHighlightOptions)

  return {
    state,
    trackedAt: latestVote?.at,
    ...(latestVote?.by ? { trackedBy: latestVote.by } : {}),
    baselineAt,
    reason: latestVote ? capitalize(describeVote(latestVote.vote)) : undefined,
    justification: latestVote
      ? `Latest PR vote update at ${latestVote.at}`
      : 'No PR vote update events found in ADO thread history.',
  }
}

export function useAdoHistoryHighlights({ adoQueryEngine, team, tagRules, workItems, cardHighlightOptions = DEFAULT_CARD_HIGHLIGHT_OPTIONS }: UseAdoHistoryHighlightsArgs): AdoHistoryHighlights {
  const [results, setResults] = useState<Record<number, HighlightResult>>({})

  useEffect(() => {
    if (!adoQueryEngine || workItems.length === 0) {
      setResults({})
      return
    }

    const abortController = new AbortController()
    const pullRequestDetailsLookup: PullRequestDetailsLookup = new Map()

    Promise.all(
      workItems.map(async (item) => {
        const result = item.kind === 'pull-request'
          ? await computePullRequestHighlight(adoQueryEngine, team, item, cardHighlightOptions)
          : await computeWorkItemHighlight(
            adoQueryEngine,
            team,
            tagRules,
            item,
            abortController.signal,
            pullRequestDetailsLookup,
            cardHighlightOptions,
          )

        return [item.id, result] as const
      }),
    )
      .then((entries) => {
        if (abortController.signal.aborted) {
          return
        }

        const next = Object.fromEntries(entries)
        // Keeping equal results lets the board skip a render, such as when a tag rule changes nothing here.
        setResults((current) => (isSameData(current, next, 2) ? current : next))
      })
      .catch(() => {
        if (!abortController.signal.aborted) {
          setResults({})
        }
      })

    return () => {
      abortController.abort()
    }
  }, [adoQueryEngine, team, tagRules, workItems, cardHighlightOptions])

  return useMemo(() => {
    const now = Date.now()
    const highlightsByItemId: Record<number, ChangeHighlightState> = {}
    const changeDetailsByItemId: Record<number, CardChangeDetail> = {}

    for (const item of workItems) {
      const result = results[item.id]
      highlightsByItemId[item.id] = result?.state ?? 'none'
      if (result) {
        changeDetailsByItemId[item.id] = getCardChangeDetail(result, now, cardHighlightOptions)
      }
    }

    return { highlightsByItemId, changeDetailsByItemId }
  }, [results, workItems, cardHighlightOptions])
}
