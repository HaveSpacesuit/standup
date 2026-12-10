import type { TrimReason } from './sprintRecovery'
import type { SprintRecovery } from './sprintRecoveryInput'
import { getFirstName } from './sprintRecoveryMention'
import type { StatusColumn } from './statusColumnStyles'

export const STATE_TEXT: Record<StatusColumn, string> = {
  Blocked: 'Blocked',
  New: 'Not started',
  Active: 'Active',
  Review: 'In review',
  Done: 'Done',
}

/** A developer's full name from the plan, or the lane key when the plan no longer has them. */
export function getMemberName(recovery: SprintRecovery, key: string): string {
  return recovery.plan.loads.get(key)?.member.name ?? key
}

export function getMemberFirstName(recovery: SprintRecovery, key: string): string {
  return getFirstName(getMemberName(recovery, key))
}

export function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function describeTrimReason(reason: TrimReason): string {
  switch (reason.kind) {
    case 'blocked': return `Blocked ${plural(reason.idleWorkingDays, 'working day')}`
    case 'no-room': return 'No one has room'
    case 'not-started': return `Not started with ${plural(reason.daysLeft, 'day')} left`
  }
}

export function formatShare(share: number): string {
  return `${Math.round(share * 100)}%`
}
