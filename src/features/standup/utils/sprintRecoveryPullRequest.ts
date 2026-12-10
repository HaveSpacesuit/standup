import type { TeamPullRequest } from '../../../ado/teamPullRequestInboxApi'
import type { WorkItemPullRequestSummary, WorkItemSummary } from '../../../ado/types'
import { getOpenPullRequests, hasFailingRequiredCheck, needsApproval } from '../components/boardAttention'
import { getPullRequestProgress } from '../components/developmentCardDisplay'
import type { FinishIdea } from './sprintRecovery'

const MATCHES: Record<FinishIdea['kind'], (pullRequest: WorkItemPullRequestSummary) => boolean> = {
  complete: (pullRequest) => getPullRequestProgress(pullRequest).ready,
  review: needsApproval,
  failing: hasFailingRequiredCheck,
}

/** The card's open pull request that the idea is about, so a card with several acts on the one it was suggested for. */
export function pickRecoveryPullRequest(card: WorkItemSummary, kind: FinishIdea['kind']): WorkItemPullRequestSummary | null {
  const open = getOpenPullRequests(card)
  return open.find(MATCHES[kind]) ?? null
}

/** The listed pull request a card's summary stands for; repositories are told apart since PR IDs repeat across them. */
export function findListedPullRequest(listed: readonly TeamPullRequest[], summary: Pick<WorkItemPullRequestSummary, 'id' | 'repositoryId'>): TeamPullRequest | null {
  const repositoryId = summary.repositoryId?.toLowerCase()
  return listed.find((pullRequest) => pullRequest.id === summary.id && (!repositoryId || pullRequest.repositoryId?.toLowerCase() === repositoryId)) ?? null
}
