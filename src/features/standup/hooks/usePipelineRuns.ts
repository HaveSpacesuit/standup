import { useEffect, useMemo, useState } from 'react'
import type { AdoRequestClient } from '../../../ado/httpClient'
import { mapWithConcurrency } from '../../../ado/concurrency'
import { loadPipelineRuns, type PipelineWindow, type RunHistory } from '../../../ado/pipelineRunsApi'
import { testPipelineSource, type TestPipeline } from '../utils/testPipelines'
import { testPipelineErrorMessage } from '../utils/testPipelineErrors'

type Query = {
  client: AdoRequestClient | null
  sources: TestPipeline[]
  range?: PipelineWindow
  nonce: number
}
type Retry = { query: Query; id: string }
type RefreshRequest = { nonce: number; showCalendarLoading: boolean }
type CachedHistory = Omit<RunHistory, 'watch'> & { nonce: number }
type Snapshot = { query: Query; retry: Retry | null; histories: Map<string, CachedHistory>; checkedAt: number | null }
export type WatchHistory = RunHistory & { pending: boolean }

const sameScope = (a: Query, b: Query) => a.client === b.client && a.sources === b.sources && a.range === b.range

export function usePipelineRuns(client: AdoRequestClient | null, watches: TestPipeline[], { nonce, showCalendarLoading }: RefreshRequest, enabled: boolean, range?: PipelineWindow) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const sourceKey = JSON.stringify(watches.map(testPipelineSource).sort((a, b) => a.id.localeCompare(b.id)))
  // The order and custom name affect presentation only, just as on Tests.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sources = useMemo(() => watches.map(testPipelineSource), [sourceKey])
  const query = useMemo(() => ({ client, sources, nonce, range }), [client, sources, nonce, range])
  const [requestedRetry, setRequestedRetry] = useState<Retry | null>(null)
  const retry = requestedRetry?.query === query ? requestedRetry : null
  const current = snapshot && sameScope(snapshot.query, query) ? snapshot : null
  const loading = Boolean(enabled && client && sources.length && (current?.query !== query || current.retry !== retry || current.checkedAt === null))
  useEffect(() => {
    if (!client || !sources.length) {
      setSnapshot(null)
      setRequestedRetry(null)
      return
    }
    if (!loading) return
    const controller = new AbortController()
    const { signal } = controller
    void mapWithConcurrency(retry ? sources.filter((watch) => watch.id === retry.id) : sources, 4, async (watch) => {
      if (signal.aborted) return
      let result: Omit<RunHistory, 'watch'>
      try {
        result = { runs: await loadPipelineRuns(client, watch, signal, range), error: null }
      } catch (cause) {
        result = { runs: [], error: testPipelineErrorMessage(cause) }
      }
      if (signal.aborted) return
      setSnapshot((previous) => {
        const histories = new Map(previous && sameScope(previous.query, query) ? previous.histories : [])
        // Runs may show a labeled last-known result. A failed calendar page cannot certify even an empty day.
        const prior = histories.get(watch.id)
        const runs = !range && result.error && prior ? prior.runs : result.runs
        histories.set(watch.id, { runs, error: result.error, nonce: query.nonce })
        return { query, retry, histories, checkedAt: null }
      })
    }).then(() => {
      if (!signal.aborted) setSnapshot((previous) => previous?.query === query ? { ...previous, checkedAt: Date.now() } : previous)
    })
    return () => controller.abort()
  }, [client, sources, range, query, retry, loading])

  const retryingId = retry && current?.retry !== retry ? retry.id : null
  const histories = useMemo((): WatchHistory[] | undefined => {
    if (!client || !watches.length || (!range && current?.histories.size !== watches.length)) return undefined
    return watches.map((watch) => {
      const result = current?.histories.get(watch.id)
      const pending = !result || watch.id === retryingId || (range !== undefined && showCalendarLoading && result.nonce !== nonce)
      return { watch, runs: result?.runs ?? [], error: result?.error ?? null, pending }
    })
  }, [client, current, range, watches, retryingId, showCalendarLoading, nonce])
  return { histories, sourceKey, checkedAt: current?.checkedAt ?? null, loading, retryWatch: (id: string) => setRequestedRetry({ query, id }) }
}
