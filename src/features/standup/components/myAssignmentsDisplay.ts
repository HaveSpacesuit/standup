import svgAdd from '@stratakit/icons/add.svg'
import svgCalendar from '@stratakit/icons/calendar.svg'
import svgClock from '@stratakit/icons/clock.svg'
import svgGitBranch from '@stratakit/icons/git-branch.svg'
import svgInspection from '@stratakit/icons/inspection.svg'
import svgLock from '@stratakit/icons/lock.svg'
import svgPlay from '@stratakit/icons/play.svg'
import svgSend from '@stratakit/icons/send.svg'
import svgStatusSuccess from '@stratakit/icons/status-success.svg'
import svgStopwatch from '@stratakit/icons/stopwatch.svg'
import { isWaitingOnQa, type AssignmentGroupKey, type AssignmentRow, type DoneWindow } from '../utils/myAssignments'
import type { TeamPullRequest } from '../../../ado/queryEngine'
import { normalizeStateName, getCardNextStep, type NextStep, type StepOwner } from './developmentCardDisplay'
import { getPullRequestTableStep, type QueueableCheck } from './pullRequestTableDisplay'
import { getFirstName } from './standupOrder'

type AssignmentGroupMeta = { label: string; iconHref: string; description: string }

const DONE_DESCRIPTION = 'Items you finished, within the window chosen in this group. Older sprints are only looked up when you choose to.'

export const ASSIGNMENT_GROUP_META: Record<AssignmentGroupKey, AssignmentGroupMeta> = {
  move: {
    label: 'Your move',
    iconHref: svgPlay,
    description: 'Something is waiting on you: a failing check, review feedback, a pull request ready to complete, or an item QA sent back.',
  },
  progress: {
    label: 'In progress',
    iconHref: svgStopwatch,
    description: 'Work you are doing, with nothing else in the way.',
  },
  waiting: {
    label: 'Waiting on others',
    iconHref: svgClock,
    description: 'With reviewers, the pipeline or QA, or blocked.',
  },
  next: {
    label: 'Up next',
    iconHref: svgCalendar,
    description: 'Assigned to you and not started.',
  },
  handed: {
    label: 'Handed off',
    iconHref: svgSend,
    description: 'You developed these and they are still in your Development row, but someone else has them now.',
  },
  done: { label: 'Done', iconHref: svgStatusSuccess, description: DONE_DESCRIPTION },
  Blocked: { label: 'Blocked', iconHref: svgLock, description: 'Items in a blocked state or tagged as blocked.' },
  Active: { label: 'Active', iconHref: svgStopwatch, description: 'Items being worked on.' },
  Review: { label: 'Review', iconHref: svgInspection, description: 'Items in code review or with QA.' },
  New: { label: 'New', iconHref: svgAdd, description: 'Items not started.' },
  Done: { label: 'Done', iconHref: svgStatusSuccess, description: DONE_DESCRIPTION },
}

export const DONE_WINDOW_LABELS: Record<DoneWindow, string> = {
  sprint: 'This sprint',
  two: 'Last 2 sprints',
  none: 'Hide done',
}

/** What the Done group lists, said on its menu button. */
export const DONE_WINDOW_SUMMARIES: Record<DoneWindow, string> = {
  sprint: 'This sprint',
  two: 'Last 2 sprints',
  none: 'Hidden',
}

export const DONE_EMPTY_NOTES: Record<DoneWindow, string> = {
  sprint: 'Nothing finished yet this sprint.',
  two: 'Nothing finished in the last 2 sprints.',
  none: '',
}


function describeMissingPullRequest(row: AssignmentRow): string {
  // The board lists only active, non-draft pull requests, so a merged or draft one can't be told from an abandoned one.
  return row.otherPullRequestCount > 0
    ? `No open pull request · ${row.otherPullRequestCount} linked`
    : 'No pull request yet'
}

function getHandedOffStep(row: AssignmentRow): NextStep | null {
  const { item } = row
  const owner: StepOwner | undefined = item.assignedTo ? { kind: 'person', identity: item.assignedTo } : undefined
  const base = getCardNextStep(item)
  if (base) {
    return { ...base, owner }
  }

  const state = normalizeStateName(item.state)
  const name = item.assignedTo?.displayName ? getFirstName(item.assignedTo.displayName) : null
  if (state === 'available for testing') {
    return { tone: 'neutral', iconHref: svgInspection, text: 'In testing', owner }
  }

  if (state === 'ready to build') {
    return {
      tone: 'neutral',
      iconHref: svgClock,
      text: 'Waiting for the next build',
      tooltip: name ? `Then ${name} tests it` : 'Then QA tests it',
      owner,
    }
  }

  return { tone: 'neutral', iconHref: svgSend, text: 'Handed off', owner }
}

/** The step of an item handed to QA that no tester has taken yet and that has no pull request left to wait on. */
export const WAITING_FOR_QA_STEP = 'Waiting for QA to pick it up'

/** True for an item that is only waiting for a tester to take it: the developer has nothing left to do or chase. */
export function isOnlyWaitingForQa(row: AssignmentRow, currentIterationName: string | null): boolean {
  return getAssignmentCardStep(row, currentIterationName)?.text === WAITING_FOR_QA_STEP
}

/** True for an item scheduled in a sprint other than the current one. */
export function isPlannedForLaterSprint(item: AssignmentRow['item'], currentIterationName: string | null): boolean {
  return Boolean(item.sprintName && currentIterationName && item.sprintName !== currentIterationName)
}

/**
 * The line saying what the item itself needs, apart from its pull requests: blocked, sent back by QA, not started,
 * or with QA. Null when its pull requests say it all, or when it is done.
 */
export function getAssignmentCardStep(row: AssignmentRow, currentIterationName: string | null): NextStep | null {
  if (row.handedOff) {
    return getHandedOffStep(row)
  }

  const { item } = row
  const base = getCardNextStep(item)
  if (base) {
    return base
  }

  if (item.status === 'New') {
    return { tone: 'neutral', iconHref: svgCalendar, text: isPlannedForLaterSprint(item, currentIterationName) ? `Planned for ${item.sprintName}` : 'Not started' }
  }

  if (row.openPullRequests.length > 0 || (row.draftPullRequestCount ?? 0) > 0) {
    return null
  }

  if (isWaitingOnQa(item)) {
    return { tone: 'neutral', iconHref: svgInspection, text: WAITING_FOR_QA_STEP }
  }

  if (item.status === 'Review') {
    return { tone: 'attention', iconHref: svgGitBranch, text: describeMissingPullRequest(row) }
  }

  return item.status === 'Active' ? { tone: 'neutral', iconHref: svgGitBranch, text: describeMissingPullRequest(row) } : null
}

export type HandoffStage = { key: 'developed' | 'merged' | 'testing' | 'done'; label: string; state: 'done' | 'current' | 'todo' }

/**
 * The line to show on a pull request's row in place of the board's own step, or undefined to keep the board's. It
 * differs where the quick actions make another line the true one: a draft waiting to be published, and expired
 * validations that are all that stands in the way of completing.
 */
export function getAssignmentPullRequestStep(
  pullRequest: TeamPullRequest,
  soleBlockerChecks: readonly QueueableCheck[],
  currentUserId?: string,
): NextStep | undefined {
  const expiredOnly = soleBlockerChecks.length > 0 && soleBlockerChecks.every((check) => check.kind !== 'failed')
  if (!pullRequest.isDraft && !expiredOnly) {
    return undefined
  }

  const { tone, iconHref, text, tooltip } = getPullRequestTableStep(pullRequest, currentUserId)
  return { tone, iconHref, text, tooltip }
}

/**
 * Where a handed-off item is on its way to Done: developed, merged, tested. Null for any other row. The board lists
 * only open pull requests, so an item with none is taken to be merged.
 */
export function getHandoffTrail(row: AssignmentRow): HandoffStage[] | null {
  if (!row.handedOff) {
    return null
  }

  const testing = normalizeStateName(row.item.state) === 'available for testing'
  // A draft is not merged either, and the board leaves it out of the open pull requests.
  const merged = testing || (row.openPullRequests.length === 0 && (row.draftPullRequestCount ?? 0) === 0)
  return [
    { key: 'developed', label: 'Developed', state: 'done' },
    { key: 'merged', label: 'Merged', state: merged ? 'done' : 'current' },
    { key: 'testing', label: 'Testing', state: testing ? 'current' : 'todo' },
    { key: 'done', label: 'Done', state: 'todo' },
  ]
}

export function describeHandoffTrail(stages: readonly HandoffStage[]): string {
  const states = { done: 'done', current: 'current', todo: 'to do' } as const
  return `Progress: ${stages.map((stage) => `${stage.label} (${states[stage.state]})`).join(', ')}`
}
