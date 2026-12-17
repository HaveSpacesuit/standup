import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TeamPullRequest } from '../../../ado/teamPullRequestInboxApi'
import {
  addPullRequestReviewWait,
  applyPullRequestReviewWaits,
  loadPullRequestReviewWaits,
  prunePullRequestReviewWaits,
  removePullRequestReviewWait,
  savePullRequestReviewWaits,
} from '../utils/pullRequestReviewWaits'

/**
 * "Wait for more updates": holds each pull request the user chose to wait on at Waiting on author in this browser until
 * something newer answers them. Returns the pull requests with the waits applied, and a way to start or stop waiting.
 */
export function usePullRequestReviewWaits(items: readonly TeamPullRequest[], currentUserId: string | undefined) {
  const [waits, setWaits] = useState(loadPullRequestReviewWaits)
  const saved = useRef(waits)
  useEffect(() => {
    if (saved.current === waits) return
    saved.current = waits
    savePullRequestReviewWaits(waits)
  }, [waits])
  useEffect(() => {
    // Without the user's identity no PR has their feedback, so the load can't tell which waits have ended.
    if (currentUserId && items.length > 0) setWaits((current) => prunePullRequestReviewWaits(current, items))
  }, [currentUserId, items])
  const onReviewWait = useCallback((pr: TeamPullRequest, waiting: boolean) => setWaits((current) =>
    waiting ? addPullRequestReviewWait(current, pr) : removePullRequestReviewWait(current, pr)), [])
  const waited = useMemo(() => applyPullRequestReviewWaits(items, waits), [items, waits])
  return { items: waited, onReviewWait }
}
