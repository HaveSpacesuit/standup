import type { TeamProfile } from '../appSettings'
import type { AdoRequestClient } from './httpClient'
import { parseIsoDate } from './adoShared'
import { parseAssignedTo, type IdentityRef } from './identity'
import type { PullRequestApiResponse } from './types'

type PullRequestListResponse = { value?: PullRequestApiResponse[] }

export type CompletedPullRequest = {
  id: number
  title: string
  closedAt: string
  /** Who completed it, which is not always the author: someone else may complete it, or auto-complete may. */
  closedBy?: IdentityRef
}

/** One page is plenty: the caller asks for a day or two of the user's own pull requests. */
const PAGE_SIZE = 100

/**
 * The pull requests a user authored that were completed on or after `since`, in any repository of the project. Reading
 * them by close time finds ones that no longer appear on the board or in the active pull request inbox.
 */
export async function fetchCompletedPullRequests(
  client: AdoRequestClient,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  userId: string,
  since: Date,
  signal?: AbortSignal,
): Promise<CompletedPullRequest[]> {
  const response = await client.request<PullRequestListResponse>({
    method: 'GET',
    orgName: team.orgName,
    path: `/${encodeURIComponent(team.projectName)}/_apis/git/pullrequests`,
    params: {
      'api-version': '7.1',
      'searchCriteria.status': 'completed',
      'searchCriteria.creatorId': userId,
      'searchCriteria.queryTimeRangeType': 'closed',
      'searchCriteria.minTime': since.toISOString(),
      '$top': PAGE_SIZE,
    },
    signal,
  })
  return (response.value ?? []).flatMap((pullRequest) => {
    const closedAt = parseIsoDate(pullRequest.closedDate)
    if (typeof pullRequest.pullRequestId !== 'number' || pullRequest.status?.toLowerCase() !== 'completed' || closedAt === null || closedAt < since.getTime()) {
      return []
    }

    const closedBy = parseAssignedTo(pullRequest.closedBy)
    return [{
      id: pullRequest.pullRequestId,
      title: pullRequest.title?.trim() || `Pull Request ${pullRequest.pullRequestId}`,
      closedAt: pullRequest.closedDate!,
      ...(closedBy ? { closedBy } : {}),
    }]
  })
}
