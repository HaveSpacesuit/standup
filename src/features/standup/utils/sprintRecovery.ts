import { AT_RISK_PROJECTED_SHARE } from './sprintForecast'
import type { StatusColumn } from './statusColumnStyles'

/*
 * Ideas for getting an at-risk sprint back on track, and the "who has room" labels that Quick assign and the lanes share.
 *
 * Nothing here estimates hours or days. Open work counts by how far along it is, and each developer's load is judged against
 * an even share of what is left, so it works for any effort scale. Everyone has the same capacity, apart from days off.
 */

/** A Blocked card unchanged for this many working days is a candidate to move to the next sprint. */
export const BLOCKED_WORKING_DAYS = 5
/** An Active card unchanged for this many working days is worth raising. */
export const QUIET_WORKING_DAYS = 3
/** With this many working days or more left, it's too early to give anything up. */
export const TOO_EARLY_WORKING_DAYS = 10
/** With this many working days or fewer left, any item that hasn't started is a candidate to trim. */
export const LATE_WORKING_DAYS = 4

const LOAD_WEIGHT: Partial<Record<StatusColumn, number>> = { New: 1, Active: 0.6, Review: 0.15 }
const QUEUE_ORDER: Partial<Record<StatusColumn, number>> = { Review: 0, Active: 1, New: 2 }
const FULL_PLATE_RATIO = 1.5
const WRAPPING_UP_RATIO = 0.2
const HAS_ROOM_RATIO = 0.6
const EPSILON = 1e-9

export type RecoveryItem = {
  id: number
  status: StatusColumn
  /** Null when the item has no estimate yet, which counts as a typical item. */
  effort: number | null
  /** 1 is the most urgent; null when unset. */
  priority: number | null
  /** The key of the developer who owns it; null when unassigned or owned by someone without a lane. */
  owner: string | null
  /** Set only on unassigned items that are ready to start, in the order they should be handed out. */
  handOutRank: number | null
  /** Working days since its last tracked change. */
  idleWorkingDays: number
  pullRequest: 'ready' | 'failing' | 'needs-review' | null
}

export type RecoveryMember = {
  key: string
  name: string
  /** Working days left in the sprint for this person, today included, after their own days off. */
  daysLeft: number
  outToday: boolean
}

export type LoadLabel = 'wrapping-up' | 'has-room' | 'full-plate'

export const LOAD_LABEL_TEXT: Record<LoadLabel, string> = {
  'wrapping-up': 'Wrapping up',
  'has-room': 'Has room',
  'full-plate': 'Full plate',
}

export type MemberLoad = {
  member: RecoveryMember
  label: LoadLabel | null
  /** Open effort, weighted by how far along each item is. */
  load: number
  /** Working days left for this person, which is what their load is spread across. */
  capacity: number
  /** Load per unit of capacity that an even split of everything left would give. */
  evenShare: number
  /** Not-started items that sit beyond an even share, which a person with a full plate could hand on. */
  beyondShare: RecoveryItem[]
}

export type RecoveryLever = 'finish' | 'stalled' | 'assign' | 'rebalance' | 'trim'

export type FinishIdea = { lever: 'finish'; key: string; kind: 'complete' | 'review' | 'failing'; itemId: number }
export type StalledIdea = { lever: 'stalled'; key: string; kind: 'blocked' | 'quiet'; itemId: number; idleWorkingDays: number }

export type PlacementReason = 'wrapping-up' | 'has-room' | 'fits'

export type PlacementCandidate = {
  memberKey: string
  /** Keeps their load at or under an even share. */
  fits: boolean
  label: LoadLabel | null
  outToday: boolean
}

/** An unassigned item (assign) or an unstarted one from a full plate (rebalance), with who could take it. */
export type PlacementIdea = {
  lever: 'assign' | 'rebalance'
  key: string
  itemId: number
  from: string | null
  to: string
  reasons: PlacementReason[]
  /** Everyone else, the suggested person first. */
  candidates: PlacementCandidate[]
}

export type NoFitIdea = { lever: 'assign' | 'rebalance'; key: string; itemId: number; from: string | null; candidates: PlacementCandidate[] }

export type TrimReason =
  | { kind: 'blocked'; idleWorkingDays: number }
  | { kind: 'no-room' }
  | { kind: 'not-started'; daysLeft: number }

export type TrimIdea = { lever: 'trim'; key: string; itemId: number; reason: TrimReason }

export type RecoveryIdea = FinishIdea | StalledIdea | PlacementIdea | TrimIdea

export type RecoveryPlan = {
  daysLeft: number
  /** Stands in for the effort of items with no estimate: the median of the sprint's estimates. */
  typicalEffort: number
  tooEarly: boolean
  /** The levers in the order to work through them. */
  order: RecoveryLever[]
  loads: Map<string, MemberLoad>
  finish: FinishIdea[]
  stalled: StalledIdea[]
  assign: PlacementIdea[]
  rebalance: PlacementIdea[]
  /** Items nobody has room for, by lever. */
  noFit: NoFitIdea[]
  trim: TrimIdea[]
}

export type RecoveryInput = {
  /** Every card in the current sprint. */
  items: readonly RecoveryItem[]
  /** The developers with a lane. */
  members: readonly RecoveryMember[]
  /** Working days left in the sprint for the team, today included. */
  daysLeft: number
}

/** Working days since a change, from how many whole days ago it was: the days after the change up to today, weekends skipped. */
export function countIdleWorkingDays(idleDays: number, today: Date): number {
  let count = 0
  for (let ago = 0; ago < idleDays; ago++) {
    const day = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ago).getDay()
    if (day !== 0 && day !== 6) {
      count++
    }
  }
  return count
}

/** The day on which trimming starts to make sense: the first one with fewer than TOO_EARLY_WORKING_DAYS left, counting that day. */
export function getTrimRecheckDate(finish: Date): Date {
  const day = new Date(finish.getFullYear(), finish.getMonth(), finish.getDate())
  let counted = 0
  for (;;) {
    if (day.getDay() !== 0 && day.getDay() !== 6 && ++counted === TOO_EARLY_WORKING_DAYS - 1) {
      return day
    }
    day.setDate(day.getDate() - 1)
  }
}

function median(values: number[]): number {
  if (values.length === 0) {
    return 0
  }
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

type Working = { load: MemberLoad; queue: RecoveryItem[]; batch: number }

function effortOf(item: RecoveryItem, typical: number): number {
  return item.effort === null ? typical : item.effort
}

/** Whether a person is a fit: counting the item in full, their load stays at or under an even share. */
function fitsLoad(load: MemberLoad, effort: number): boolean {
  return !load.member.outToday && load.capacity > 0 && (load.load + effort) / load.capacity <= load.evenShare + EPSILON
}

function labelFor(load: number, capacity: number, evenShare: number, queue: readonly RecoveryItem[], outToday: boolean): LoadLabel | null {
  if (outToday || capacity <= 0) {
    return null
  }
  const ratio = evenShare > 0 ? load / capacity / evenShare : 0
  if (ratio >= FULL_PLATE_RATIO) {
    return 'full-plate'
  }
  if (queue.length > 0 && ratio <= WRAPPING_UP_RATIO && !queue.some((item) => item.status === 'New')) {
    return 'wrapping-up'
  }
  return ratio <= HAS_ROOM_RATIO ? 'has-room' : null
}

/** The not-started items to hand on from a full plate, lowest priority and largest first, until the rest is an even share. */
function pickBeyondShare(load: number, capacity: number, evenShare: number, queue: readonly RecoveryItem[], typical: number): RecoveryItem[] {
  const beyond: RecoveryItem[] = []
  let remaining = load
  const candidates = queue
    .filter((item) => item.status === 'New')
    .sort((a, b) => (b.priority ?? 3) - (a.priority ?? 3) || effortOf(b, typical) - effortOf(a, typical) || b.id - a.id)
  for (const item of candidates) {
    if (remaining <= evenShare * capacity) {
      break
    }
    beyond.push(item)
    remaining -= effortOf(item, typical)
  }
  return beyond
}

export function planRecovery({ items, members, daysLeft }: RecoveryInput): RecoveryPlan {
  const typical = median(items.map((item) => item.effort ?? 0).filter((effort) => effort > 0))
  const open = items.filter((item) => item.status !== 'Done')
  const pool = open.filter((item) => item.handOutRank !== null && item.owner === null && item.status === 'New')

  const base = members.map((member) => {
    const queue = open
      .filter((item) => item.owner === member.key && LOAD_WEIGHT[item.status] !== undefined)
      .sort((a, b) => (QUEUE_ORDER[a.status] ?? 9) - (QUEUE_ORDER[b.status] ?? 9) || (a.priority ?? 3) - (b.priority ?? 3) || a.id - b.id)
    const load = queue.reduce((sum, item) => sum + effortOf(item, typical) * (LOAD_WEIGHT[item.status] ?? 0), 0)
    return { member, queue, load, capacity: Math.max(0, member.daysLeft) }
  })
  const totalCapacity = base.reduce((sum, entry) => sum + entry.capacity, 0)
  const totalLoad = base.reduce((sum, entry) => sum + entry.load, 0) + pool.reduce((sum, item) => sum + effortOf(item, typical), 0)
  const evenShare = totalCapacity > 0 ? totalLoad / totalCapacity : 0

  const loads = new Map<string, MemberLoad>()
  const working = new Map<string, Working>()
  for (const { member, queue, load, capacity } of base) {
    const label = labelFor(load, capacity, evenShare, queue, member.outToday)
    const memberLoad: MemberLoad = {
      member,
      label,
      load,
      capacity,
      evenShare,
      beyondShare: label === 'full-plate' ? pickBeyondShare(load, capacity, evenShare, queue, typical) : [],
    }
    loads.set(member.key, memberLoad)
    working.set(member.key, { load: { ...memberLoad }, queue, batch: 0 })
  }

  // Unassigned work goes first, then what full plates could hand on. Offers are planned together, so nobody is offered everything.
  const candidatesToPlace = [
    ...[...pool].sort((a, b) => (a.handOutRank ?? 0) - (b.handOutRank ?? 0) || a.id - b.id).map((item) => ({ item, lever: 'assign' as const })),
    ...[...loads.values()]
      .flatMap((entry) => entry.beyondShare.map((item) => ({ item, lever: 'rebalance' as const })))
      .sort((a, b) => (a.item.priority ?? 3) - (b.item.priority ?? 3) || a.item.id - b.item.id),
  ]

  const assign: PlacementIdea[] = []
  const rebalance: PlacementIdea[] = []
  const noFit: NoFitIdea[] = []
  for (const { item, lever } of candidatesToPlace) {
    const effort = effortOf(item, typical)
    const candidates = [...working.values()]
      .filter((entry) => entry.load.member.key !== item.owner)
      .map((entry) => {
        const fits = fitsLoad(entry.load, effort)
        const margin = entry.load.capacity > 0 ? entry.load.evenShare - (entry.load.load + effort) / entry.load.capacity : -9
        const score = (entry.load.label === 'wrapping-up' && entry.batch === 0 ? 1.5 : 0) + margin * 2 - entry.batch * 1.5
        return { entry, fits, score }
      })
      .sort((a, b) => Number(b.fits) - Number(a.fits) || b.score - a.score)
    const list: PlacementCandidate[] = candidates.map(({ entry, fits }) => ({
      memberKey: entry.load.member.key,
      fits,
      label: entry.load.label,
      outToday: entry.load.member.outToday,
    }))
    const best = candidates[0]
    const key = `${lever}:${item.id}`
    if (best?.fits) {
      const reasons: PlacementReason[] = []
      if (best.entry.batch === 0 && best.entry.load.label === 'wrapping-up') {
        reasons.push('wrapping-up')
      } else if (best.entry.batch === 0 && best.entry.load.label === 'has-room') {
        reasons.push('has-room')
      }
      reasons.push('fits')
      best.entry.load.load += effort
      best.entry.batch++
      ;(lever === 'assign' ? assign : rebalance).push({ lever, key, itemId: item.id, from: item.owner, to: best.entry.load.member.key, reasons, candidates: list })
    } else {
      noFit.push({ lever, key, itemId: item.id, from: item.owner, candidates: list })
    }
  }

  const finish: FinishIdea[] = []
  const stalled: StalledIdea[] = []
  for (const item of open) {
    const pullRequestKind = item.pullRequest === 'ready' ? 'complete' : item.pullRequest === 'failing' ? 'failing' : item.pullRequest === 'needs-review' ? 'review' : null
    if (pullRequestKind) {
      finish.push({ lever: 'finish', key: `finish:${item.id}`, kind: pullRequestKind, itemId: item.id })
    }
    if (item.status === 'Blocked' && item.idleWorkingDays >= BLOCKED_WORKING_DAYS) {
      stalled.push({ lever: 'stalled', key: `stalled:${item.id}`, kind: 'blocked', itemId: item.id, idleWorkingDays: item.idleWorkingDays })
    } else if (item.status === 'Active' && item.idleWorkingDays >= QUIET_WORKING_DAYS) {
      stalled.push({ lever: 'stalled', key: `stalled:${item.id}`, kind: 'quiet', itemId: item.id, idleWorkingDays: item.idleWorkingDays })
    }
  }
  const finishOrder = { complete: 0, review: 1, failing: 2 }
  finish.sort((a, b) => finishOrder[a.kind] - finishOrder[b.kind] || a.itemId - b.itemId)
  stalled.sort((a, b) => Number(a.kind !== 'blocked') - Number(b.kind !== 'blocked') || a.itemId - b.itemId)

  const tooEarly = daysLeft >= TOO_EARLY_WORKING_DAYS
  const trim = tooEarly ? [] : planTrim(open, noFit, daysLeft, typical)

  return {
    daysLeft,
    typicalEffort: typical,
    tooEarly,
    order: daysLeft <= LATE_WORKING_DAYS ? ['finish', 'stalled', 'trim', 'assign', 'rebalance'] : ['finish', 'stalled', 'assign', 'rebalance', 'trim'],
    loads,
    finish,
    stalled,
    assign,
    rebalance,
    noFit,
    trim,
  }
}

/** Candidates in the order they would be moved: blocked longest first, then what nobody has room for, then late in the sprint anything not started, lowest priority first. */
function planTrim(open: readonly RecoveryItem[], noFit: readonly NoFitIdea[], daysLeft: number, typical: number): TrimIdea[] {
  const byId = new Map(open.map((item) => [item.id, item]))
  const ideas = new Map<number, TrimIdea>()
  const add = (item: RecoveryItem, reason: TrimReason) => {
    if (!ideas.has(item.id)) {
      ideas.set(item.id, { lever: 'trim', key: `trim:${item.id}`, itemId: item.id, reason })
    }
  }
  const lowestFirst = (a: RecoveryItem, b: RecoveryItem) => (b.priority ?? 3) - (a.priority ?? 3) || effortOf(b, typical) - effortOf(a, typical) || a.id - b.id

  open
    .filter((item) => item.status === 'Blocked' && item.idleWorkingDays >= BLOCKED_WORKING_DAYS)
    .sort((a, b) => b.idleWorkingDays - a.idleWorkingDays || a.id - b.id)
    .forEach((item) => add(item, { kind: 'blocked', idleWorkingDays: item.idleWorkingDays }))
  noFit
    .map((idea) => byId.get(idea.itemId))
    .filter((item): item is RecoveryItem => item !== undefined)
    .sort(lowestFirst)
    .forEach((item) => add(item, { kind: 'no-room' }))
  if (daysLeft <= LATE_WORKING_DAYS) {
    open.filter((item) => item.status === 'New').sort(lowestFirst).forEach((item) => add(item, { kind: 'not-started', daysLeft }))
  }
  return [...ideas.values()]
}

/** Whether an item would fit a person, as Quick assign shows next to each row. False for someone without a lane. */
export function itemFitsMember(plan: RecoveryPlan, memberKey: string, item: RecoveryItem): boolean {
  const load = plan.loads.get(memberKey)
  return load !== undefined && fitsLoad(load, effortOf(item, plan.typicalEffort))
}

/** The unassigned items that fit a person, most urgent first. Quick assign suggests these for the person it is opened for. */
export function suggestItemsForMember(plan: RecoveryPlan, memberKey: string, pool: readonly RecoveryItem[], limit = 2): RecoveryItem[] {
  return pool
    .filter((item) => item.handOutRank !== null && itemFitsMember(plan, memberKey, item))
    .sort((a, b) => (a.priority ?? 3) - (b.priority ?? 3) || (a.handOutRank ?? 0) - (b.handOutRank ?? 0) || a.id - b.id)
    .slice(0, limit)
}

export type VisibleIdeas = {
  finish: FinishIdea[]
  stalled: StalledIdea[]
  assign: PlacementIdea[]
  rebalance: PlacementIdea[]
  trim: TrimIdea[]
  noFit: NoFitIdea[]
}

/** The ideas still showing, with the snoozed and already handled ones left out. */
export function getVisibleIdeas(plan: RecoveryPlan, isHidden: (key: string) => boolean): VisibleIdeas {
  return {
    finish: plan.finish.filter((idea) => !isHidden(idea.key)),
    stalled: plan.stalled.filter((idea) => !isHidden(idea.key)),
    assign: plan.assign.filter((idea) => !isHidden(idea.key)),
    rebalance: plan.rebalance.filter((idea) => !isHidden(idea.key)),
    trim: plan.trim.filter((idea) => !isHidden(idea.key)),
    noFit: plan.noFit.filter((idea) => !isHidden(idea.key)),
  }
}

/** How many suggestions the panel's walk through would visit; trim candidates only count when moving scope is possible. */
export function countVisibleIdeas(ideas: VisibleIdeas, trimUsable: boolean): number {
  return ideas.finish.length + ideas.stalled.length + ideas.assign.length + ideas.rebalance.length + ideas.noFit.length + (trimUsable ? ideas.trim.length : 0)
}

/**
 * The shortest run of trim candidates that leaves the sprint no longer at risk, or all of them when even that isn't enough.
 * `projectedShare` is the forecast's share of scope that will be Done if the given items moved to the next sprint.
 */
export function pickTrimToRecover(candidates: readonly TrimIdea[], projectedShare: (itemIds: readonly number[]) => number): { itemIds: number[]; share: number; enough: boolean } {
  const itemIds: number[] = []
  let share = projectedShare(itemIds)
  for (const candidate of candidates) {
    if (share >= AT_RISK_PROJECTED_SHARE) {
      break
    }
    itemIds.push(candidate.itemId)
    share = projectedShare(itemIds)
  }
  return { itemIds, share, enough: share >= AT_RISK_PROJECTED_SHARE }
}
