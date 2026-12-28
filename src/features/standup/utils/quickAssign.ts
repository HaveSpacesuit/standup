import type { TeamIterationOption, WorkItemSummary } from '../../../ado/types'
import { DEFAULT_TAG_RULES, resolveMatchingTagRules, shouldHideByTagRules, type TagRule } from '../../../ado/workItemStatus'
import { applyTagRulesToItem } from './boardFilters'
import { compareRankedBacklogBugs, rankBacklogBug } from './backlogValue'
import { findNextIteration } from './backlogSprint'
import { matchingAttentionTags } from './attentionTags'

export function isQuickAssignable(item: WorkItemSummary, tagRules: TagRule[] = DEFAULT_TAG_RULES): boolean {
  const type = item.workItemType?.trim().toLowerCase()
  return item.kind !== 'pull-request'
    && (type === 'product backlog item' || type === 'bug')
    && !item.assignedTo
    && item.effort !== 0
    && typeof item.state === 'string' && item.state.trim().length > 0
    && !shouldHideByTagRules(item.tags, tagRules)
    && !resolveMatchingTagRules(item.tags, tagRules).some((rule) => rule.action === 'Blocked')
    && applyTagRulesToItem(item, tagRules)?.status === 'New'
}

export type QuickAssignGroup = {
  key: string
  label: string
  detail?: 'Current sprint' | 'Next sprint'
  waitingForPredecessors?: true
  items: WorkItemSummary[]
}

export function groupQuickAssignDependencies(
  groups: QuickAssignGroup[],
  predecessors: ReadonlyMap<number, ReadonlySet<number>>,
): QuickAssignGroup[] {
  if (!predecessors.size) return groups
  const ready: QuickAssignGroup[] = []
  const waiting = new Map<number, WorkItemSummary>()
  for (const group of groups) {
    const items = group.items.filter((item) => {
      if (!predecessors.has(item.id)) return true
      waiting.set(item.id, item)
      return false
    })
    if (items.length) ready.push({ ...group, items })
  }
  if (!waiting.size) return groups

  const ordered: WorkItemSummary[] = []
  const visited = new Set<number>()
  const visit = (item: WorkItemSummary) => {
    if (visited.has(item.id)) return
    // Mark before walking links so a cycle stays in the waiting group without looping.
    visited.add(item.id)
    for (const id of predecessors.get(item.id) ?? []) {
      const predecessor = waiting.get(id)
      if (predecessor) visit(predecessor)
    }
    ordered.push(item)
  }
  for (const item of waiting.values()) visit(item)
  return [...ready, { key: 'waiting-for-predecessors', label: 'Waiting on predecessors', waitingForPredecessors: true, items: ordered }]
}

const normalize = (value: string) => value.trim().toLowerCase()
const time = (value?: string) => {
  const parsed = value ? Date.parse(value) : NaN
  return Number.isFinite(parsed) ? parsed : Infinity
}
const compareNumber = (a: number, b: number) => a === b ? 0 : a < b ? -1 : 1

export function getQuickAssignGroups(
  items: readonly WorkItemSummary[],
  iterations: readonly TeamIterationOption[],
  tagRules: TagRule[] = DEFAULT_TAG_RULES,
): QuickAssignGroup[] {
  return getUnassignedWorkItemGroups(items.filter((item) => isQuickAssignable(item, tagRules)), iterations)
}

/** Shares the picker's sprint and priority order without filtering out other Unassigned-row cards. */
export function getUnassignedWorkItemGroups(
  items: readonly WorkItemSummary[],
  iterations: readonly TeamIterationOption[],
): QuickAssignGroup[] {
  const iterationByPath = new Map(iterations.map((iteration) => [normalize(iteration.path), iteration]))
  const next = findNextIteration(iterations)
  const groups = new Map<string, QuickAssignGroup>()
  for (const item of items) {
    const key = normalize(item.iterationPath ?? '')
    const iteration = iterationByPath.get(key)
    const group = groups.get(key) ?? {
      key,
      label: iteration?.name ?? item.sprintName ?? item.iterationPath ?? 'No sprint',
      detail: iteration?.timeFrame === 'current' ? 'Current sprint'
        : iteration && iteration === next ? 'Next sprint' : undefined,
      items: [],
    }
    group.items.push(item)
    groups.set(key, group)
  }
  for (const group of groups.values()) {
    group.items = sortByQuickAssignPriority(group.items)
  }
  return [...groups.values()].sort((a, b) =>
    compareNumber(time(iterationByPath.get(a.key)?.startDate), time(iterationByPath.get(b.key)?.startDate))
    || a.label.localeCompare(b.label, undefined, { numeric: true }) || a.key.localeCompare(b.key))
}

/** Quick assign's within-sprint order, without filtering out assigned or otherwise ineligible work. */
export function sortByQuickAssignPriority(items: readonly WorkItemSummary[]): WorkItemSummary[] {
  const bugs = new Map(items.filter((item) => item.workItemType?.trim().toLowerCase() === 'bug')
    .map((item) => [item.id, rankBacklogBug({ ...item, workItemUrl: item.workItemUrl ?? '' })]))
  const priorityGroup = (item: WorkItemSummary) => {
    const type = normalize(item.workItemType ?? '')
    if (type === 'product backlog item') return 0
    if (type === 'bug') return matchingAttentionTags(item, ['attention needed']).length ? 1 : 2
    return 3
  }
  const effort = (item: WorkItemSummary) => item.effort !== undefined && Number.isFinite(item.effort) ? item.effort : -Infinity
  return items.toSorted((a, b) => {
    const priority = priorityGroup(a) - priorityGroup(b)
    if (priority) return priority
    const aBug = bugs.get(a.id)
    const bBug = bugs.get(b.id)
    if (aBug && bBug) return compareRankedBacklogBugs(aBug, bBug)
    if (Boolean(aBug) !== Boolean(bBug)) return aBug ? 1 : -1
    return compareNumber(effort(b), effort(a)) || compareNumber(time(a.createdAt), time(b.createdAt)) || a.id - b.id
  })
}
