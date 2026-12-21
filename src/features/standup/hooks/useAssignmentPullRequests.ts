import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AdoQueryEngine, TeamPullRequest, TeamPullRequestInboxResult } from '../../../ado/queryEngine'
import { replaceTeamPullRequest } from '../../../ado/teamPullRequestInboxApi'
import type { TeamProfile } from '../../../appSettings'
import type { CompletePr, LoadMergeStrategies } from '../components/CompletePullRequestDialog'
import { getPullRequestKey } from '../utils/assignmentPullRequests'
import type { PublishDraft, QueueOutcome, QueueValidation } from './usePullRequestActions'
import { isAbortError, toErrorMessage } from './queryErrors'

const NO_PULL_REQUESTS: readonly TeamPullRequest[] = []
const NOT_RELOADING: ReadonlySet<string> = new Set()

type StoredInbox = {
  scope: string
  status: 'loading' | 'ready' | 'error'
  result: TeamPullRequestInboxResult | null
  error: string | null
}

/** What the quick actions on a pull request call. They are stable, so a row that has not changed does not render again. */
export type AssignmentPullRequestActions = {
  onQueue: QueueValidation
  onPublish: PublishDraft
  onLoadMergeStrategies: LoadMergeStrategies
  onComplete: CompletePr
}

type UseAssignmentPullRequestsOptions = {
  queryEngine: AdoQueryEngine | null
  team: TeamProfile | undefined
  /** Whether any listed item has a pull request. Nothing is read until one does. */
  enabled: boolean
  /** Changes when the team's data is refreshed, which clears the engine's cached pull requests. */
  reloadKey: number | null
  /** Refreshes the board, which decides what the page lists as open, after an action changes it. */
  onBoardRefresh: () => void
  /** Counts the page's own refreshes, for a page that has no board refresh to follow: from 1 up, each read skips the engine's cache. */
  refreshNonce?: number
}

/**
 * The team's pull request inbox, read once the page has an item with a pull request, with the actions that change one:
 * queue or re-run its validations, publish it, complete it. An action reads just its pull request again, so the rest
 * of the list stays in place.
 */
export function useAssignmentPullRequests({ queryEngine, team, enabled, reloadKey, onBoardRefresh, refreshNonce = 0 }: UseAssignmentPullRequestsOptions) {
  const [stored, setStored] = useState<StoredInbox | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [reloading, setReloading] = useState<ReadonlyMap<string, number>>(() => new Map())
  const retry = useCallback(() => setAttempt((current) => current + 1), [])
  const refreshBoard = useRef(onBoardRefresh)
  useEffect(() => {
    refreshBoard.current = onBoardRefresh
  }, [onBoardRefresh])

  const scope = enabled && queryEngine && team
    ? JSON.stringify([team.id, team.orgName, team.projectName, team.repoName, team.teamName])
    : null

  useEffect(() => {
    if (!scope || !queryEngine || !team) {
      return
    }

    const controller = new AbortController()
    // A reload keeps the pull requests on screen; a different team starts empty.
    const resultFrom = (current: StoredInbox | null) => (current?.scope === scope ? current.result : null)
    setStored((current) => ({ scope, status: 'loading', result: resultFrom(current), error: null }))
    queryEngine.getTeamPullRequestInbox(team, controller.signal, { forceRefresh: refreshNonce > 0 })
      .then((result) => {
        if (!controller.signal.aborted) {
          setStored({ scope, status: 'ready', result, error: null })
        }
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted || isAbortError(reason)) {
          return
        }

        setStored((current) => ({
          scope,
          status: 'error',
          result: resultFrom(current),
          error: toErrorMessage(reason, 'Unable to load pull requests.'),
        }))
      })

    return () => controller.abort()
  }, [queryEngine, team, scope, reloadKey, attempt, refreshNonce])

  const current = scope && stored?.scope === scope ? stored : null
  const result = current?.result ?? null
  const teamId = result?.teamId
  const currentUserId = result?.currentUserId

  /** Reads only this pull request, keeping the others in place. */
  const readRow = useCallback(async (pullRequest: TeamPullRequest) => {
    if (!queryEngine || !team || !scope || !teamId) {
      throw new Error('Pull request context is unavailable. Refresh the page before reloading this pull request.')
    }

    const key = getPullRequestKey(pullRequest)
    setReloading((map) => new Map(map).set(key, (map.get(key) ?? 0) + 1))
    try {
      const row = await queryEngine.reloadTeamPullRequest(team, pullRequest, { teamId, currentUserId })
      setStored((latest) => latest?.scope === scope && latest.result
        ? { ...latest, result: replaceTeamPullRequest(latest.result, pullRequest, row) }
        : latest)
    } finally {
      setReloading((map) => {
        const next = new Map(map)
        const remaining = (map.get(key) ?? 1) - 1
        if (remaining > 0) next.set(key, remaining)
        else next.delete(key)
        return next
      })
    }
  }, [currentUserId, queryEngine, scope, team, teamId])

  // After a write, fall back to reading the whole inbox rather than leave an unconfirmed action showing.
  const reloadRow = useCallback(async (pullRequest: TeamPullRequest) => {
    try {
      await readRow(pullRequest)
    } catch {
      retry()
    }
  }, [readRow, retry])

  const actions = useMemo<AssignmentPullRequestActions>(() => ({
    onQueue: async (pullRequest, checks) => {
      if (!queryEngine || !team) throw new Error('Select a team before queueing validation.')
      const outcome: QueueOutcome = { queued: [], failed: [] }
      for (const check of checks) {
        try {
          if (check.kind === 'failed') {
            await queryEngine.requeueFailedPullRequestBuild(team, pullRequest, check.evaluationId)
          } else {
            await queryEngine.requeueExpiredPullRequestBuild(team, pullRequest, check.evaluationId)
          }
          outcome.queued.push(check)
        } catch (reason) {
          outcome.failed.push({ check, message: reason instanceof Error ? reason.message : 'Unable to queue this validation.' })
        }
      }

      if (outcome.queued.length) void reloadRow(pullRequest)
      return outcome
    },
    // A published pull request is not on the board until the board is read again, so refreshing it is what keeps the row.
    onPublish: async (pullRequest) => {
      if (!queryEngine || !team) throw new Error('Select a team before publishing a draft.')
      await queryEngine.publishDraftPullRequest(team, pullRequest)
      refreshBoard.current()
    },
    onLoadMergeStrategies: async (pullRequest, signal) => {
      if (!queryEngine || !team) throw new Error('Select a team before completing a pull request.')
      return queryEngine.getAllowedMergeStrategies(team, pullRequest, signal)
    },
    // Completing can move the item on, such as to Done, so the board is read again once it has merged.
    onComplete: async (pullRequest, options) => {
      if (!queryEngine || !team) throw new Error('Select a team before completing a pull request.')
      const completion = await queryEngine.completePullRequest(team, pullRequest, options)
      void reloadRow(pullRequest)
      if (completion === 'completed') refreshBoard.current()
      return completion
    },
  }), [queryEngine, reloadRow, team])

  const reloadingKeys = useMemo(() => (reloading.size > 0 ? new Set(reloading.keys()) : NOT_RELOADING), [reloading])

  return {
    pullRequests: result?.items ?? NO_PULL_REQUESTS,
    currentUserId,
    /** Nothing has been read yet. */
    loading: current?.status === 'loading' && result === null,
    /** A read is under way, whether or not the pull requests on screen came from an earlier one. */
    reading: current?.status === 'loading',
    syncedAt: result?.syncedAt ?? null,
    error: current?.error ?? null,
    retry,
    /** Reads one pull request again, keeping the rest in place; a failed read falls back to reading the whole inbox. */
    reloadPullRequest: reloadRow,
    reloadingKeys,
    actions,
  }
}
