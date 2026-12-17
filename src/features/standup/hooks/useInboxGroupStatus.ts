import { useEffect } from 'react'

/** What the page's refresh button and sync time need from one group of sections. */
export type InboxGroupStatus = { loading: boolean; syncedAt: number | null }

/** Receives a group's status, or null once the group is no longer listed. */
export type InboxStatusReporter = (groupId: string, status: InboxGroupStatus | null) => void

/** Tells the page how a group is doing, and that it is gone when the group stops being listed. */
export function useInboxGroupStatus(groupId: string, loading: boolean, syncedAt: number | null, report: InboxStatusReporter) {
  useEffect(() => {
    report(groupId, { loading, syncedAt })
  }, [groupId, loading, syncedAt, report])
  useEffect(() => () => report(groupId, null), [groupId, report])
}
