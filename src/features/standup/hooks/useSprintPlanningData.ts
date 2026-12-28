import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { mapWithConcurrency } from '../../../ado/concurrency'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import { loadSprintRetrospective } from '../../../ado/sprintRetrospectiveApi'
import type { SprintDaysOff, TeamIterationOption, TeamMember, WorkItemSummary, WorkItemUpdate } from '../../../ado/types'
import { resolveUpdateTimestamp } from '../../../ado/workItemHistoryTimeline'
import { applyWorkItemPatch, matchesWorkItemPatch, workItemUrlFor } from '../../../ado/workItemPatch'
import type { ProjectWorkItemState } from '../../../ado/workItemTypesApi'
import type { TeamProfile } from '../../../appSettings'
import type { QaOptions } from '../utils/qaOptions'
import { resolveQaTesters } from '../utils/qaTesters'
import { resolveQualityAssuranceProjectConfig } from '../utils/qualityAssuranceBuckets'
import { getPlanningSprints, getDefaultPlanningSprint, isOpenWorkItem, type PlanningSprint } from '../utils/sprintPlanning'
import { getClosedSprints, getNextSprint, getPreviousSprint, getSprintWindow, type RetrospectiveSprint, type SprintRetrospective } from '../utils/sprintRetrospective'
import { toErrorMessage } from './queryErrors'
import { useWorkItemPatches } from './useWorkItemPatches'

export type PlanningEngine = Pick<AdoQueryEngine,
  | 'getTeamIterations' | 'getTeamMembers' | 'getProjectWorkItemStatesByType' | 'getSprintRetrospective' | 'getSprintDaysOffForCalendar'
  | 'getWorkItemUpdates' | 'clearWorkItemUpdatesCache' | 'getSprintScopeChanges' | 'getWorkItemsForCurrentAndNextIteration' | 'subscribeWorkItemPatches'>

type Load<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error'; message: string }

export type BaselineEntry =
  | { status: 'ready'; retrospective: SprintRetrospective }
  | { status: 'error'; message: string }

type Setup = { iterations: TeamIterationOption[]; members: TeamMember[]; statesByType: Record<string, ProjectWorkItemState[]> }

export type ScheduledWork = { items: WorkItemSummary[]; syncedAt: number; previousLoad: number | null }
type Snapshot = ScheduledWork & { source: BaselineEntry | null }

type Args = {
  queryEngine: PlanningEngine | null
  team: TeamProfile | undefined
  patConfigured: boolean
  workItemTypes: readonly string[]
  qaOptions: Pick<QaOptions, 'testers' | 'stateGroups'>
  targetPath: string | null
}

const effortOf = (items: readonly WorkItemSummary[]) => items.reduce((sum, item) => sum + (item.effort ?? 0), 0)

/** The kickoff and live lists suffice here; unlike a retrospective we don't need every intervening day's membership. */
async function readForecastHistory(
  engine: PlanningEngine, team: TeamProfile, sprint: PlanningSprint, items: WorkItemSummary[],
  statesByType: Setup['statesByType'], workItemTypes: string[], testingStates: string[],
): Promise<BaselineEntry> {
  const window = getSprintWindow(sprint)
  if (!window) return { status: 'error', message: 'The current sprint has invalid dates.' }
  try {
    const { startItemIds } = await engine.getSprintScopeChanges(team, sprint.path, new Date(window.kickoffAt).toISOString(), undefined, {
      includeWorkItemTypes: workItemTypes,
    })
    const current = new Map(items.filter((item) => item.kind !== 'pull-request' && item.iterationPath?.toLowerCase() === sprint.path.toLowerCase())
      .map((item) => [item.id, item]))
    const ids = new Set([...startItemIds, ...current.keys()])
    const retrospective = await loadSprintRetrospective([...ids], async (id) => {
      const updates = await engine.getWorkItemUpdates(team, id)
      const changed = current.get(id)?.recentActivityAt
      const last = updates.at(-1)
      const timestamp = last && resolveUpdateTimestamp(last)
      // A hand-off outside this app can be newer than the shared cached assignment trail.
      if (changed && (!timestamp || Date.parse(timestamp) < Date.parse(changed))) {
        engine.clearWorkItemUpdatesCache(team, [id])
        return engine.getWorkItemUpdates(team, id)
      }
      return updates
    }, sprint, {
      areaPath: team.areaPath, statesByType, workItemTypes, testingStates,
    })
    const planned = new Set(retrospective.items.filter((item) => item.planned).map((item) => item.id))
    if (retrospective.unreadItemIds.length || startItemIds.some((id) => !planned.has(id))) {
      return { status: 'error', message: 'Current sprint history is incomplete. Refresh scheduled work to retry.' }
    }
    return { status: 'ready', retrospective }
  } catch (error) {
    return { status: 'error', message: toErrorMessage(error, 'Current sprint history could not be read.') }
  }
}

/**
 * Everything the Sprint planning page reads: the team's sprints and people, the finished sprints its forecast learns
 * from (read one at a time, newest first, so progress shows), and the planned sprint's days off and open work.
 */
export function useSprintPlanningData({ queryEngine, team, patConfigured, workItemTypes, qaOptions, targetPath }: Args) {
  const [setup, setSetup] = useState<{ teamId: string; load: Load<Setup> } | null>(null)
  const [setupVersion, setSetupVersion] = useState(0)
  const [baseline, setBaseline] = useState<Record<string, BaselineEntry>>({})
  const baselineRef = useRef(baseline)
  baselineRef.current = baseline
  const [historyVersion, setHistoryVersion] = useState(0)
  const [daysOff, setDaysOff] = useState<{ key: string; byPath: Map<string, SprintDaysOff>; missing: string[] } | null>(null)
  const [scheduled, setScheduled] = useState<{ key: string; load: Load<Snapshot> } | null>(null)
  const [scheduledVersion, setScheduledVersion] = useState(0)
  const [scheduledPending, setScheduledPending] = useState(false)
  const [daysOffVersion, setDaysOffVersion] = useState(0)
  const [updatesByItemId, setUpdatesByItemId] = useState<{ key: string; value: Record<number, WorkItemUpdate[]>; missing: number } | null>(null)

  const typesKey = JSON.stringify([...workItemTypes].map((type) => type.toLowerCase()).sort())
  const stateGroups = useMemo(
    () => team ? resolveQualityAssuranceProjectConfig(team, qaOptions.stateGroups).stateGroups : null,
    [team, qaOptions.stateGroups],
  )
  const testingKey = JSON.stringify(stateGroups?.testing ?? [])
  const scopeKey = team ? `${team.id}|${typesKey}|${testingKey}` : ''
  const ready = Boolean(team && patConfigured && queryEngine)

  useEffect(() => {
    if (!team || !ready || !queryEngine) return undefined
    let cancelled = false
    setSetup((current) => current?.teamId === team.id && setupVersion === 0 ? current : { teamId: team.id, load: { status: 'loading' } })
    Promise.all([
      queryEngine.getTeamIterations(team),
      queryEngine.getTeamMembers(team, undefined, { forceRefresh: setupVersion > 0 }),
      queryEngine.getProjectWorkItemStatesByType(team),
    ]).then(
      ([iterations, members, statesByType]) => {
        if (!cancelled) setSetup({ teamId: team.id, load: { status: 'ready', value: { iterations, members, statesByType } } })
      },
      (error: unknown) => {
        if (!cancelled) setSetup({ teamId: team.id, load: { status: 'error', message: toErrorMessage(error, 'The team could not be read.') } })
      },
    )
    return () => { cancelled = true }
  }, [team, ready, queryEngine, setupVersion])

  const setupLoad = setup && team && setup.teamId === team.id ? setup.load : ready ? { status: 'loading' as const } : null
  const setupValue = setupLoad?.status === 'ready' ? setupLoad.value : null
  const iterations = useMemo(() => setupValue?.iterations ?? [], [setupValue])
  const planningSprints = useMemo(() => getPlanningSprints(iterations), [iterations])
  const target: PlanningSprint | null = planningSprints.find((sprint) => sprint.path === targetPath) ?? getDefaultPlanningSprint(planningSprints)
  const current = planningSprints.find((sprint) => sprint.timeFrame === 'current')
  const source = current && target?.timeFrame === 'future' && getNextSprint(iterations, current)?.path === target.path ? current : null
  const baselineSprints = useMemo(() => getClosedSprints(iterations).slice(0, 5), [iterations])
  const baselineKeyOf = useCallback((sprint: Pick<RetrospectiveSprint, 'path'>) => `${scopeKey}|${sprint.path.toLowerCase()}`, [scopeKey])

  // Finished sprints don't change, so each is read once per scope; a history refresh rereads the ones asked for.
  const forcedPaths = useRef(new Set<string>())
  useEffect(() => {
    if (!team || !queryEngine || !setupValue || !baselineSprints.length) return undefined
    let cancelled = false
    const types = JSON.parse(typesKey) as string[]
    const testingStates = JSON.parse(testingKey) as string[]
    void (async () => {
      for (const sprint of baselineSprints) {
        const key = baselineKeyOf(sprint)
        const forced = forcedPaths.current.has(key)
        if (cancelled) return
        if (baselineRef.current[key] && !forced) continue
        const next = getNextSprint(setupValue.iterations, sprint)
        const previous = getPreviousSprint(setupValue.iterations, sprint)
        let entry: BaselineEntry
        try {
          const retrospective = await queryEngine.getSprintRetrospective(team, sprint, {
            next: next ? { name: next.name, path: next.path, startDate: next.startDate } : null,
            previous: previous ? { name: previous.name, path: previous.path, finishDate: previous.finishDate } : null,
          }, { includeWorkItemTypes: types, testingStates, forceRefresh: forced })
          entry = { status: 'ready', retrospective }
        } catch (error) {
          entry = { status: 'error', message: toErrorMessage(error, 'The sprint could not be read.') }
        }
        forcedPaths.current.delete(key)
        if (cancelled) return
        setBaseline((current) => ({ ...current, [key]: entry }))
      }
    })()
    return () => { cancelled = true }
  }, [team, queryEngine, setupValue, baselineSprints, typesKey, testingKey, baselineKeyOf, historyVersion])

  const baselineEntries = useMemo(
    () => baselineSprints.map((sprint) => ({ sprint, entry: baseline[baselineKeyOf(sprint)] as BaselineEntry | undefined })),
    [baselineSprints, baseline, baselineKeyOf],
  )
  const baselineLoaded = baselineEntries.filter(({ entry }) => entry).length
  const baselineComplete = baselineLoaded === baselineSprints.length

  // Refresh the whole calendar together: a save can change historical working days as well as the planned sprint.
  const daysOffKey = JSON.stringify([team?.id, target?.path, source?.path, baselineSprints.map((sprint) => sprint.path), daysOffVersion])
  const refreshedDaysOffVersion = useRef(0)
  useEffect(() => {
    if (!team || !queryEngine || !target) return undefined
    let cancelled = false
    const forceRefresh = daysOffVersion !== refreshedDaysOffVersion.current
    const byPath = new Map<string, SprintDaysOff>()
    void mapWithConcurrency([target, ...(source ? [source] : []), ...baselineSprints], 3, async (sprint) => {
      if (cancelled) return
      try {
        byPath.set(sprint.path, await queryEngine.getSprintDaysOffForCalendar(team, sprint, { forceRefresh }))
      } catch {
        return sprint.name
      }
    }).then((results) => {
      if (cancelled) return
      refreshedDaysOffVersion.current = daysOffVersion
      setDaysOff({ key: daysOffKey, byPath, missing: results.filter((name): name is string => name !== undefined) })
    })
    return () => { cancelled = true }
  }, [team, queryEngine, target, source, baselineSprints, daysOffKey, daysOffVersion])

  const targetKey = target && team ? `${scopeKey}|${target.path.toLowerCase()}|${source?.path ?? ''}` : null

  const statesByType = setupValue?.statesByType
  const snapshot = scheduled?.key === targetKey && scheduled.load.status === 'ready' ? scheduled.load.value : null
  const targetPathKey = target?.path.toLowerCase()
  const openScheduled = useCallback((items: WorkItemSummary[]) => items.filter((item) =>
    item.kind !== 'pull-request' && item.iterationPath?.toLowerCase() === targetPathKey
    && statesByType && isOpenWorkItem(item, statesByType)), [statesByType, targetPathKey])

  // Keep moved items in the snapshot: a failed move or Undo patches the same item back into the sprint.
  useWorkItemPatches(queryEngine, (patch) => {
    if (!team || !targetPathKey || patch.workItemUrl.toLowerCase() !== workItemUrlFor(team, patch.id).toLowerCase()) return
    const path = patch.fields.iterationPath?.toLowerCase()
    const incoming = (path === targetPathKey || (source && path === source.path.toLowerCase()))
      && !snapshot?.items.some((item) => matchesWorkItemPatch(item, patch))
    // An incoming item needs a full read to verify its area and type. Bulk fills refresh once on completion.
    if (!patch.preview && !patch.bulk && (incoming || scheduledPending)) {
      setScheduledVersion((version) => version + 1)
    }
    if (!snapshot || incoming) return
    setScheduled((current) => {
      if (current?.key !== targetKey || current.load.status !== 'ready') return current
      const { value } = current.load
      const items = applyWorkItemPatch(value.items, patch)
      if (items === value.items) return current
      return { ...current, load: { status: 'ready', value: { ...value, items } } }
    })
  })

  useEffect(() => {
    if (!team || !queryEngine || !target || !targetKey || !statesByType) return undefined
    let cancelled = false
    const types = JSON.parse(typesKey) as string[]
    setScheduled((current) => current?.key === targetKey && current.load.status === 'ready' ? current : { key: targetKey, load: { status: 'loading' } })
    setScheduledPending(true)
    queryEngine.getWorkItemsForCurrentAndNextIteration(team, undefined, {
      includeIterationPaths: source ? [target.path, source.path] : [target.path],
      includeWorkItemTypes: types,
      // A move can add work to a previously cached sprint whose list didn't contain that item.
      forceRefresh: true,
    }).then(
      async (items) => {
        if (cancelled) return
        const history = source ? await readForecastHistory(queryEngine, team, source, items, statesByType, types, JSON.parse(testingKey)) : null
        if (cancelled) return
        setScheduledPending(false)
        setScheduled((current) => ({
          key: targetKey,
          load: {
            status: 'ready',
            value: {
              items,
              source: history,
              syncedAt: Date.now(),
              previousLoad: current?.key === targetKey && current.load.status === 'ready' ? effortOf(openScheduled(current.load.value.items)) : null,
            },
          },
        }))
      },
      (error: unknown) => {
        if (cancelled) return
        setScheduledPending(false)
        setScheduled({ key: targetKey, load: { status: 'error', message: toErrorMessage(error, 'The sprint\u2019s work could not be read.') } })
      },
    )
    return () => { cancelled = true }
  }, [team, queryEngine, target, targetKey, typesKey, testingKey, source, statesByType, scheduledVersion, openScheduled])

  // Testers are who QA options name; otherwise they're inferred from the baseline items' history, read already.
  const configuredTesters = qaOptions.testers
  const updatesKey = `${scopeKey}|${baselineSprints.map((sprint) => sprint.path).join('|')}|${historyVersion}`
  useEffect(() => {
    if (configuredTesters.length || !team || !queryEngine || !baselineComplete) return undefined
    let cancelled = false
    const ids = [...new Set(baselineEntries.flatMap(({ entry }) => entry?.status === 'ready' ? entry.retrospective.items.map((item) => item.id) : []))]
    const value: Record<number, WorkItemUpdate[]> = {}
    void mapWithConcurrency(ids, 6, async (id) => {
      if (cancelled) return
      try {
        value[id] = await queryEngine.getWorkItemUpdates(team, id)
      } catch {
        return id
      }
    }).then((results) => {
      if (!cancelled) setUpdatesByItemId({ key: updatesKey, value, missing: results.filter((id) => id !== undefined).length })
    })
    return () => { cancelled = true }
  }, [configuredTesters.length, team, queryEngine, baselineEntries, baselineComplete, updatesKey])

  const members = useMemo(() => setupValue?.members ?? [], [setupValue])
  const updates = updatesByItemId?.key === updatesKey ? updatesByItemId.value : null
  const testers = useMemo(() => {
    if (!stateGroups) return null
    if (!configuredTesters.length && !updates) return null
    return resolveQaTesters({ configuredNames: configuredTesters, teamMembers: members, updatesByItemId: updates ?? {}, stateGroups })
  }, [configuredTesters, members, updates, stateGroups])

  const currentDaysOff = daysOff?.key === daysOffKey ? daysOff : null
  const scheduledLoad = useMemo<Load<ScheduledWork> | null>(() => {
    if (!targetKey) return null
    if (scheduled?.key !== targetKey) return { status: 'loading' }
    if (scheduled.load.status !== 'ready') return scheduled.load
    const { value } = scheduled.load
    return { status: 'ready', value: { syncedAt: value.syncedAt, previousLoad: value.previousLoad, items: openScheduled(value.items) } }
  }, [scheduled, targetKey, openScheduled])

  const refreshScheduled = useCallback(() => setScheduledVersion((version) => version + 1), [])
  const reloadDaysOff = useCallback(() => setDaysOffVersion((version) => version + 1), [])
  const retrySetup = useCallback(() => setSetupVersion((version) => version + 1), [])
  const refreshSprintHistory = useCallback((sprint: Pick<RetrospectiveSprint, 'path'>) => {
    const key = baselineKeyOf(sprint)
    forcedPaths.current.add(key)
    setBaseline((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
    setHistoryVersion((version) => version + 1)
  }, [baselineKeyOf])
  const retryFailedHistory = useCallback(() => {
    setBaseline((current) => Object.fromEntries(Object.entries(current).filter(([, entry]) => entry.status !== 'error')))
    setHistoryVersion((version) => version + 1)
  }, [])

  return {
    setup: setupLoad,
    iterations,
    members,
    statesByType: statesByType ?? null,
    planningSprints,
    target,
    baselineSprints,
    baselineEntries,
    baselineLoaded,
    baselineComplete,
    daysOff: currentDaysOff,
    targetDaysOff: currentDaysOff && target ? currentDaysOff.byPath.get(target.path) ?? null : undefined,
    forecastSource: snapshot?.source ?? null,
    forecastItems: snapshot?.items,
    testingStates: stateGroups?.testing,
    scheduled: scheduledLoad,
    scheduledPending,
    testers,
    missingQaHistories: updates && !configuredTesters.length ? updatesByItemId?.missing ?? 0 : 0,
    refreshScheduled,
    reloadDaysOff,
    retrySetup,
    refreshSprintHistory,
    retryFailedHistory,
  }
}
