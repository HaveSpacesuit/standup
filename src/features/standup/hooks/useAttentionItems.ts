import { useEffect, useMemo, useState } from 'react'
import type { AdoQueryEngine, WorkItemSummary } from '../../../ado/queryEngine'
import type { TeamProfile } from '../../../appSettings'
import { DEFAULT_ATTENTION_TAGS, matchingAttentionTags } from '../utils/attentionTags'
import { toErrorMessage } from './queryErrors'
import { workItemUrlFor } from '../../../ado/workItemPatch'

export type AttentionItemsState = {
  items: WorkItemSummary[]
  loading: boolean
  error: string | null
  itemRefreshWarning?: string
  syncedAt: number | null
}

const EMPTY_ITEMS: WorkItemSummary[] = []

export function useAttentionItems({ engine, team, tags = DEFAULT_ATTENTION_TAGS, enabled, reloadNonce }: {
  engine: AdoQueryEngine | null
  team: Pick<TeamProfile, 'id' | 'orgName' | 'projectName' | 'areaPath'>
  tags?: readonly string[]
  enabled: boolean
  reloadNonce: number
}): AttentionItemsState {
  const tagsKey = JSON.stringify(tags)
  const configuredTags = useMemo(() => JSON.parse(tagsKey) as string[], [tagsKey])
  const key = JSON.stringify([team.id, team.orgName, team.projectName, team.areaPath, tagsKey, reloadNonce])
  const [snapshot, setSnapshot] = useState<(AttentionItemsState & { key: string; engine: AdoQueryEngine }) | null>(null)
  const canLoad = enabled && Boolean(engine && team.id && configuredTags.length)

  useEffect(() => {
    if (!canLoad || !engine) return
    let active = true
    let loaded: { items: WorkItemSummary[]; syncedAt: number } | undefined
    const pending = new Map<number, Promise<WorkItemSummary | null>>()
    const warnings = new Map<number, string>()
    const showLoaded = () => {
      if (loaded) setSnapshot({
        key, engine, ...loaded, loading: false, error: null,
        itemRefreshWarning: [...warnings.values()].join(' ') || undefined,
      })
    }
    setSnapshot({ key, engine, items: EMPTY_ITEMS, loading: true, error: null, syncedAt: null })
    engine.getAttentionItems(team, configuredTags).then(
      (result) => {
        if (!active) return
        loaded = result
        showLoaded()
      },
      (error: unknown) => {
        if (active) setSnapshot({ key, engine, items: EMPTY_ITEMS, loading: false, error: toErrorMessage(error, 'Unable to check attention tags. Refresh to retry.'), syncedAt: null })
      },
    )
    const unsubscribe = engine.subscribeWorkItemPatches?.((patch) => {
      const { id } = patch
      // The list loader itself retries if a confirmed change arrives during its read.
      if (!loaded || patch.preview || patch.workItemUrl.toLowerCase() !== workItemUrlFor(team, id).toLowerCase()) return
      if (!pending.has(id) && !warnings.has(id) && !loaded.items.some((item) => item.id === id) && !matchingAttentionTags(patch.fields, configuredTags).length) return

      const read = engine.getAttentionItem(team, id, configuredTags)
      pending.set(id, read)
      read.then((item) => {
        if (!active || pending.get(id) !== read || !loaded) return
        pending.delete(id)
        const { items } = loaded
        const index = items.findIndex((entry) => entry.id === id)
        const next = index === -1
          ? item ? [...items, item] : items
          : items.toSpliced(index, 1, ...(item ? [item] : []))
        loaded = { ...loaded, items: next }
        warnings.delete(id)
        showLoaded()
      }, (error: unknown) => {
        if (!active || pending.get(id) !== read) return
        pending.delete(id)
        warnings.set(id, `Couldn't refresh #${id}. ${toErrorMessage(error, 'Refresh to retry.')}`)
        showLoaded()
      })
    })
    return () => { active = false; unsubscribe?.() }
  }, [engine, canLoad, key, configuredTags, team])

  const current = canLoad && snapshot?.key === key && snapshot.engine === engine ? snapshot : null
  return {
    items: current?.items ?? EMPTY_ITEMS,
    loading: canLoad && (!current || current.loading),
    error: current?.error ?? null,
    itemRefreshWarning: current?.itemRefreshWarning,
    syncedAt: current?.syncedAt ?? null,
  }
}
