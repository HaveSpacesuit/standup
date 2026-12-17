import { useEffect, useState } from 'react'
import { mapWithConcurrency } from '../../../ado/concurrency'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import { matchesWorkItemPatch, patchWorkItem } from '../../../ado/workItemPatch'
import type { TeamProfile } from '../../../appSettings'
import type { InboxQueryItem } from '../utils/inboxEntries'
import { loadPinnedQueryIds, recordSavedQueryVisit } from '../utils/savedQueries'
import { isAbortError, toErrorMessage } from './queryErrors'
import { useWorkItemPatches } from './useWorkItemPatches'

// Each pinned query reads every item it returns, so only a couple run at once.
const QUERY_CONCURRENCY = 2

type Snapshot = { items: InboxQueryItem[]; pinned: number; error: string | null; checkedAt: number }

type UseSavedQueryInboxArgs = {
  adoQueryEngine: AdoQueryEngine | null
  team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName'> | undefined
  enabled: boolean
  reloadNonce: number
}

/**
 * The work items that entered the team's pinned queries since the viewer last saw them. Reading a query records the
 * visit the way the Queries page does, so an item is new for the day and the two pages agree on what is new.
 */
export function useSavedQueryInbox({ adoQueryEngine, team, enabled, reloadNonce }: UseSavedQueryInboxArgs) {
  const [snapshot, setSnapshot] = useState<{ teamId: string; value: Snapshot } | null>(null)
  const [reading, setReading] = useState(false)
  const teamId = team?.id
  const orgName = team?.orgName
  const projectName = team?.projectName

  useEffect(() => {
    if (!enabled || !adoQueryEngine || !teamId || orgName === undefined || projectName === undefined) return undefined
    const engine = adoQueryEngine
    const controller = new AbortController()
    const { signal } = controller
    const scope = { id: teamId, orgName, projectName }

    async function read(): Promise<Snapshot> {
      let pins: string[]
      try {
        pins = loadPinnedQueryIds(scope)
      } catch (cause) {
        return { items: [], pinned: 0, error: toErrorMessage(cause, 'Pinned queries could not be read from browser storage.'), checkedAt: Date.now() }
      }
      const byId = new Map<number, InboxQueryItem>()
      const failures: string[] = []
      await mapWithConcurrency(pins, QUERY_CONCURRENCY, async (queryId) => {
        try {
          const results = await engine.getSavedQueryResults(scope, queryId, signal)
          if (signal.aborted) return
          const { newIds } = recordSavedQueryVisit(scope.orgName, scope.projectName, queryId, results.items.map((item) => item.id))
          const isNew = new Set(newIds)
          for (const item of results.items) {
            if (!isNew.has(item.id)) continue
            const known = byId.get(item.id)
            if (known) known.queryNames.push(results.query.name)
            else byId.set(item.id, { item, queryNames: [results.query.name] })
          }
        } catch (cause) {
          if (!isAbortError(cause) && !signal.aborted) failures.push(toErrorMessage(cause, 'A pinned query could not be loaded.'))
        }
      })
      return { items: [...byId.values()], pinned: pins.length, error: failures.length ? [...new Set(failures)].join(' ') : null, checkedAt: Date.now() }
    }

    setReading(true)
    void read().then((value) => {
      if (signal.aborted) return
      setSnapshot({ teamId, value })
      setReading(false)
    })
    return () => controller.abort()
  }, [adoQueryEngine, enabled, teamId, orgName, projectName, reloadNonce])

  useWorkItemPatches(adoQueryEngine, (patch) => setSnapshot((current) => {
    if (!current?.value.items.some(({ item }) => matchesWorkItemPatch(item, patch))) return current
    const items = current.value.items.map((entry) => (matchesWorkItemPatch(entry.item, patch) ? { ...entry, item: patchWorkItem(entry.item, patch) } : entry))
    return { ...current, value: { ...current.value, items } }
  }))

  const current = snapshot && snapshot.teamId === teamId ? snapshot.value : null
  const active = enabled && Boolean(adoQueryEngine && teamId)
  return {
    items: current?.items ?? [],
    /** How many queries are pinned; null until they have been read. */
    pinned: current?.pinned ?? null,
    error: current?.error ?? null,
    checkedAt: current?.checkedAt ?? null,
    loading: active && (reading || current === null),
  }
}
