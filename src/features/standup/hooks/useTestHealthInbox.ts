import { useEffect, useState } from 'react'
import type { AdoRequestClient } from '../../../ado/httpClient'
import { mapWithConcurrency } from '../../../ado/concurrency'
import { loadTestPoints, type TestPoint } from '../../../ado/testPipelinesApi'
import type { InboxTestAlert } from '../utils/inboxEntries'
import { createTestTimeAxis, testPipelineHealth } from '../utils/testHealth'
import { testPipelineErrorMessage } from '../utils/testPipelineErrors'
import {
  filterTestPointsByPassRate,
  loadTestHealthOptions,
  loadTestLookbackDays,
  loadTestPassRateFilter,
  loadTestPipelines,
  testLookbackStart,
  testPipelineSource,
} from '../utils/testPipelines'

// Each pipeline reads every run in its lookback, in a handful of requests apiece, so only a couple load at once.
const PIPELINE_CONCURRENCY = 2
// Runs are kept this long, so opening the Inbox again soon after doesn't read them all again. A refresh always reads fresh.
const POINTS_KEPT_MS = 5 * 60 * 1000

const keptPoints = new Map<string, { readAt: number; points: TestPoint[] }>()

type Snapshot = { alerts: InboxTestAlert[]; configured: number; error: string | null; checkedAt: number }

const NO_ALERTS: InboxTestAlert[] = []

type UseTestHealthInboxArgs = {
  client: AdoRequestClient | null
  enabled: boolean
  reloadNonce: number
}

/**
 * Every pipeline on Tests with how its latest run compares to its usual results, measured the way Tests does it with the
 * same pipelines, lookback, pass-rate filter and options. Which statuses are alerts is up to the caller.
 */
export function useTestHealthInbox({ client, enabled, reloadNonce }: UseTestHealthInboxArgs) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const [reading, setReading] = useState(false)

  useEffect(() => {
    if (!enabled || !client) return undefined
    const reader = client
    const controller = new AbortController()
    const { signal } = controller
    // The first read of a visit may reuse what a recent visit read; a refresh may not.
    const mayReuse = reloadNonce === 0

    async function read(): Promise<Snapshot> {
      let settings
      try {
        settings = {
          pipelines: loadTestPipelines(),
          lookbackDays: loadTestLookbackDays(),
          passRateFilter: loadTestPassRateFilter(),
          healthOptions: loadTestHealthOptions(),
        }
      } catch (cause) {
        return {
          alerts: [],
          configured: 0,
          error: cause instanceof Error ? cause.message : 'The Tests settings could not be read from browser storage.',
          checkedAt: Date.now(),
        }
      }
      const { pipelines, lookbackDays, passRateFilter, healthOptions } = settings
      const fetchedAt = Date.now()
      const failures: string[] = []
      const series = await mapWithConcurrency(pipelines, PIPELINE_CONCURRENCY, async (pipeline) => {
        const source = testPipelineSource(pipeline)
        const cacheKey = JSON.stringify([source, lookbackDays])
        const kept = keptPoints.get(cacheKey)
        if (mayReuse && kept && fetchedAt - kept.readAt < POINTS_KEPT_MS) return { pipeline, points: kept.points }
        try {
          const points = await loadTestPoints(reader, source, lookbackDays, signal)
          keptPoints.set(cacheKey, { readAt: fetchedAt, points })
          return { pipeline, points }
        } catch (cause) {
          if (!signal.aborted) failures.push(`${pipeline.name}: ${testPipelineErrorMessage(cause)}`)
          return null
        }
      })
      const axis = createTestTimeAxis({ start: new Date(testLookbackStart(lookbackDays, fetchedAt)).getTime(), end: fetchedAt })
      const alerts = series.flatMap((entry) => {
        if (!entry) return []
        const health = testPipelineHealth(filterTestPointsByPassRate(entry.points, passRateFilter), axis, healthOptions)
        return health ? [{ pipeline: entry.pipeline, health, axis }] : []
      })
      return { alerts, configured: pipelines.length, error: failures.length ? failures.join(' · ') : null, checkedAt: Date.now() }
    }

    setReading(true)
    void read().then((value) => {
      if (signal.aborted) return
      setSnapshot(value)
      setReading(false)
    })
    return () => controller.abort()
  }, [client, enabled, reloadNonce])

  const active = enabled && client !== null
  return {
    alerts: snapshot?.alerts ?? NO_ALERTS,
    /** How many pipelines Tests has; null until they have been read. */
    configured: snapshot?.configured ?? null,
    error: snapshot?.error ?? null,
    checkedAt: snapshot?.checkedAt ?? null,
    loading: active && (reading || snapshot === null),
  }
}
