import type { TeamMember, WorkItemSummary } from '../../../ado/types'
import { sortByQuickAssignPriority } from '../utils/quickAssign'
import { formatRetrospectiveEffort } from '../utils/retrospectiveDisplay'
import { MIN_HEAD_START_SAMPLES, type HeadStart } from '../utils/sprintHeadStart'
import type { SprintPlan } from '../utils/sprintPlanning'
import type { RetrospectiveItem, RetrospectiveOutcome } from '../utils/sprintRetrospective'
import type { AttentionBarFacet } from './AttentionBar'

export const PLANNING_COLORS = {
  scheduled: 'var(--stratakit-color-bg-accent-base)',
  projected: 'repeating-linear-gradient(45deg, var(--stratakit-color-bg-accent-base) 0 2px, var(--stratakit-color-bg-accent-muted) 2px 5px)',
  flexible: 'repeating-linear-gradient(135deg, var(--stratakit-color-bg-accent-muted) 0 4px, transparent 4px 8px)',
  over: 'var(--stratakit-color-bg-attention-base)',
  added: 'var(--stratakit-color-bg-info-base)',
  completed: 'var(--stratakit-color-bg-positive-base)',
  planned: 'var(--stratakit-color-bg-accent-base)',
} as const

export const roundPoints = (value: number) => Math.round(value * 10) / 10

/** Points to one decimal place, dropping ".0". */
export const formatPoints = (value: number) => formatRetrospectiveEffort(roundPoints(value))

export const formatShare = (share: number, decimals = 0) => `${(share * 100).toFixed(decimals).replace(/\.0+$/, '')}%`

export const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

export const formatPointCount = (value: number) => plural(roundPoints(value), 'point')

export function describeCommitmentGap(gap: number) {
  const remaining = roundPoints(gap)
  if (remaining === 0) return 'at commitment'
  return `${plural(Math.abs(remaining), 'point')} ${remaining < 0 ? 'over commitment' : 'left for new work'}`
}

export const HEAD_START_STAGE_LABELS = { development: 'In development', review: 'In review', testing: 'In testing' }

const HEAD_START_REASONS = {
  availability: 'There is no verified delivery forecast for this sprint.',
  'no-gain': 'Work at these stages didn’t finish more often than unstarted work.',
  usual: 'The usual head start is already in expected delivery.',
  'not-better': 'Adjusting for early starts didn’t improve past forecasts.',
}

function missingHeadStartEvidence({ freshShare, freshKickoffs, stages }: HeadStart): string {
  const required = MIN_HEAD_START_SAMPLES
  if (freshShare === null) return `Unstarted work at kickoff: ${freshKickoffs} of ${required} required sprints.`
  return stages.filter((row) => row.reason === 'history').map(({ stage, share, kickoffs, comparisons }) => {
    const label = HEAD_START_STAGE_LABELS[stage]
    return share === null ? `${label} at kickoff: ${kickoffs} of ${required} required sprints.`
      : `${label}: ${comparisons} of ${required} required forecast comparisons.`
  }).join(' ')
}

export function describeHeadStart(headStart: HeadStart): string {
  const { reason, credit, effort } = headStart
  if (reason === 'loading') return 'Counted in full while we check earlier sprints.'
  if (reason === 'history') return `Counted in full. ${missingHeadStartEvidence(headStart)}`
  if (reason) return `Counted in full. ${HEAD_START_REASONS[reason]}`
  return `With a head start of ${formatPointCount(credit)}, we count ${formatPoints(effort - credit)} of those points toward the commitment.`
}

export type WorkSelection = { kind: 'all' } | { kind: 'underway' } | { kind: 'member'; member: TeamMember } | { kind: 'other' }

/** The History developer filter's value for items no current developer is credited with; "" shows everyone. */
export const OTHER_DEVELOPERS = '__other__'

export const memberKey = (member: TeamMember) => member.id ?? member.uniqueName ?? member.displayName

export function selectScheduledItems(plan: SprintPlan, selection: WorkSelection): WorkItemSummary[] {
  if (selection.kind === 'all' || selection.kind === 'underway') {
    const items = [...plan.rows.flatMap((row) => row.items), ...plan.otherItems]
    return sortByQuickAssignPriority(selection.kind === 'all' ? items : items.filter((item) => plan.headStart?.byItem.has(item.id)))
  }
  const items = selection.kind === 'other'
    ? plan.otherItems
    : plan.rows.find((row) => row.member === selection.member)?.items ?? []
  return items.toSorted((a, b) =>
    Number(plan.reassignIds.has(b.id)) - Number(plan.reassignIds.has(a.id))
    || (a.assignedTo?.displayName ?? '\uffff').localeCompare(b.assignedTo?.displayName ?? '\uffff')
    || a.id - b.id)
}

export type HistoryFacet = 'planned' | 'added' | RetrospectiveOutcome

export const HISTORY_FACETS: readonly AttentionBarFacet<HistoryFacet>[] = [
  { key: 'planned', label: 'Planned', tone: 'neutral', description: 'In the sprint at kickoff.' },
  { key: 'added', label: 'Added', tone: 'info', description: 'Joined the sprint after kickoff.' },
  { key: 'completed', label: 'Completed', tone: 'positive', description: 'Became Done during the sprint and counts toward velocity.' },
  { key: 'carried-over', label: 'Carried over', tone: 'attention', description: 'Still open when the sprint ended, or moved to the next sprint on its last day.' },
  { key: 'moved-out', label: 'Moved out', tone: 'critical', description: 'Left the sprint before its last day, or for somewhere other than the next sprint.' },
  { key: 'between-sprints', label: 'Finished between sprints', tone: 'neutral', description: 'Carried in, then finished after the previous sprint closed and before this one started. Counted for the previous sprint.' },
  { key: 'already-done', label: 'Already done', tone: 'neutral', description: 'Finished before the sprint started, so it isn’t counted toward velocity.' },
]

export function matchesHistoryFacet(item: RetrospectiveItem, facet: HistoryFacet): boolean {
  if (facet === 'planned') return item.planned
  if (facet === 'added') return !item.planned
  return item.outcome === facet
}

const OUTCOME_ORDER: Record<RetrospectiveOutcome, number> = { completed: 0, 'carried-over': 1, 'moved-out': 2, 'between-sprints': 3, 'already-done': 4 }

/** Completed first, then carried over, moved out, finished between sprints, and already done; planned before added. */
export const sortHistoryItems = (items: readonly RetrospectiveItem[]) => [...items].sort((a, b) =>
  OUTCOME_ORDER[a.outcome] - OUTCOME_ORDER[b.outcome] || Number(b.planned) - Number(a.planned) || a.id - b.id)
