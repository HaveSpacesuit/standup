import { useEffect, useState } from 'react'
import type { AdoQueryEngine, CompletedPullRequest } from '../../../ado/queryEngine'
import type { TeamProfile } from '../../../appSettings'
import { isAbortError } from './queryErrors'

const NONE: readonly CompletedPullRequest[] = []

type UseCompletedPullRequestsOptions = {
  queryEngine: AdoQueryEngine | null
  team: Pick<TeamProfile, 'orgName' | 'projectName'> | undefined
  /** The signed-in user's Azure DevOps identity ID; nothing is read without it. */
  userId: string | undefined
  /** The earliest completion time to read, in milliseconds. */
  since: number
}

type Stored = { key: string; pullRequests: readonly CompletedPullRequest[]; failed: boolean }

/** The user's own pull requests completed since a time, read once when it is first used. */
export function useCompletedPullRequests({ queryEngine, team, userId, since }: UseCompletedPullRequestsOptions) {
  const [stored, setStored] = useState<Stored | null>(null)
  const orgName = team?.orgName
  const projectName = team?.projectName
  const key = queryEngine && orgName !== undefined && projectName !== undefined && userId
    ? JSON.stringify([orgName, projectName, userId, since])
    : null

  useEffect(() => {
    if (!key || !queryEngine || orgName === undefined || projectName === undefined || !userId) {
      return
    }

    const controller = new AbortController()
    queryEngine.getCompletedPullRequests({ orgName, projectName }, userId, new Date(since), controller.signal)
      .then((pullRequests) => {
        if (!controller.signal.aborted) setStored({ key, pullRequests, failed: false })
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted && !isAbortError(reason)) setStored({ key, pullRequests: NONE, failed: true })
      })
    return () => controller.abort()
  }, [key, queryEngine, orgName, projectName, userId, since])

  const current = key && stored?.key === key ? stored : null
  return {
    pullRequests: current?.pullRequests ?? NONE,
    /** The read failed, so the completed pull requests are missing from the notes rather than absent. */
    failed: current?.failed ?? false,
  }
}
