import { itemFitsMember, suggestItemsForMember } from './sprintRecovery'
import type { SprintRecovery } from './sprintRecoveryInput'
import { getMemberFirstName } from './sprintRecoveryText'

/** What the recovery plan can say about handing one person more work, for the Quick assign picker. */
export type QuickAssignAdvice = {
  firstName: string
  /** "has room for more", "is out today": finishes the sentence that starts with the first name. */
  state: string
  /** "Out Thu–Fri", already counted in the load. */
  daysOff: string | null
  /** The unassigned items that fit this person, most urgent first. */
  suggestedIds: readonly number[]
  /** Whether each unassigned item in the current sprint keeps this person's load at or under an even share. */
  fits: ReadonlyMap<number, boolean>
}

const MAX_SUGGESTED = 2

/** Null when the plan doesn't cover this lane, such as outside an active sprint. */
export function getQuickAssignAdvice(recovery: SprintRecovery, memberKey: string): QuickAssignAdvice | null {
  const load = recovery.plan.loads.get(memberKey)
  if (!load) {
    return null
  }

  const lane = recovery.lanes.get(memberKey)
  const state = load.member.outToday ? 'is out today'
    : load.label === 'full-plate' ? 'has a full plate'
      : load.label === 'wrapping-up' ? 'is close to wrapping up'
        : load.label === 'has-room' ? 'has room for more'
          : 'has a steady load'
  return {
    firstName: getMemberFirstName(recovery, memberKey),
    state,
    daysOff: load.member.outToday ? null : lane?.daysOff ?? null,
    suggestedIds: suggestItemsForMember(recovery.plan, memberKey, recovery.pool, MAX_SUGGESTED).map((item) => item.id),
    fits: new Map(recovery.pool.map((item) => [item.id, itemFitsMember(recovery.plan, memberKey, item)])),
  }
}
