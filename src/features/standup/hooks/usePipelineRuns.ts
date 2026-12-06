import { useEffect, useMemo, useState } from 'react'
import type { AdoRequestClient } from '../../../ado/httpClient'
import { loadPipelineRuns, type RunHistory } from '../../../ado/pipelineRunsApi'
import { testPipelineSource, type TestPipeline } from '../utils/testPipelines'
import { testPipelineErrorMessage } from '../utils/testPipelineErrors'

type Snapshot = {
  client: AdoRequestClient
  sources: TestPipeline[]
  histories: Map<string, Omit<RunHistory, 'watch'>>
  checkedAt: number
  nonce: number
}

export function usePipelineRuns(client: AdoRequestClient | null, watches: TestPipeline[], nonce: number) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const sourceKey = JSON.stringify(watches.map(testPipelineSource).sort((a, b) => a.id.localeCompare(b.id)))
  // The order and custom name affect presentation only, just as on Tests.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sources = useMemo(() => watches.map(testPipelineSource), [sourceKey])
  useEffect(() => {
    if (!client || !sources.length) {
      setSnapshot(null)
      return
    }
    const controller = new AbortController()
    Promise.allSettled(sources.map((watch) => loadPipelineRuns(client, watch, controller.signal))).then((results) => {
      if (controller.signal.aborted) return
      setSnapshot((previous) => ({
        client, sources, nonce, checkedAt: Date.now(),
        histories: new Map<string, Omit<RunHistory, 'watch'>>(results.map((result, index) => {
          const { id } = sources[index]
          if (result.status === 'fulfilled') return [id, { runs: result.value, error: null }]
          const prior = previous?.client === client ? previous.histories.get(id) : null
          return [id, { runs: prior?.runs ?? [], error: testPipelineErrorMessage(result.reason) }]
        })),
      }))
    })
    return () => controller.abort()
  }, [client, sources, nonce])

  const current = snapshot?.client === client && snapshot.sources === sources ? snapshot : null
  return {
    histories: current ? watches.map((watch) => ({ watch, ...current.histories.get(watch.id)! })) : undefined,
    sourceKey,
    checkedAt: current?.checkedAt ?? null,
    loading: Boolean(client && watches.length && current?.nonce !== nonce),
  }
}
