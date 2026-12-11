import svgAdd from '@stratakit/icons/add.svg'
import svgCalendar from '@stratakit/icons/calendar.svg'
import svgClock from '@stratakit/icons/clock.svg'
import svgGitBranch from '@stratakit/icons/git-branch.svg'
import svgInspection from '@stratakit/icons/inspection.svg'
import svgLock from '@stratakit/icons/lock.svg'
import svgPlay from '@stratakit/icons/play.svg'
import svgStatusSuccess from '@stratakit/icons/status-success.svg'
import svgStopwatch from '@stratakit/icons/stopwatch.svg'
import { isWaitingOnQa, type AssignmentGroupKey, type AssignmentRow } from '../utils/myAssignments'
import { getCardNextStep, type NextStep } from './developmentCardDisplay'

type AssignmentGroupMeta = { label: string; iconHref: string; description: string }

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
  done: {
    label: 'Done',
    iconHref: svgStatusSuccess,
    description: 'Finished in the current sprint.',
  },
  Blocked: { label: 'Blocked', iconHref: svgLock, description: 'Items in a blocked state or tagged as blocked.' },
  Active: { label: 'Active', iconHref: svgStopwatch, description: 'Items being worked on.' },
  Review: { label: 'Review', iconHref: svgInspection, description: 'Items in code review or with QA.' },
  New: { label: 'New', iconHref: svgAdd, description: 'Items not started.' },
  Done: { label: 'Done', iconHref: svgStatusSuccess, description: 'Finished in the current sprint.' },
}

function describeMissingPullRequest(row: AssignmentRow): string {
  // The board lists only active, non-draft pull requests, so a merged or draft one can't be told from an abandoned one.
  return row.otherPullRequestCount > 0
    ? `No open pull request · ${row.otherPullRequestCount} linked`
    : 'No pull request yet'
}

/**
 * The line saying what the item itself needs, apart from its pull requests: blocked, sent back by QA, not started,
 * or with QA. Null when its pull requests say it all, or when it is done.
 */
export function getAssignmentCardStep(row: AssignmentRow, currentIterationName: string | null): NextStep | null {
  const { item } = row
  const base = getCardNextStep(item)
  if (base) {
    return base
  }

  if (item.status === 'New') {
    const planned = item.sprintName && currentIterationName && item.sprintName !== currentIterationName
    return { tone: 'neutral', iconHref: svgCalendar, text: planned ? `Planned for ${item.sprintName}` : 'Not started' }
  }

  if (row.openPullRequests.length > 0) {
    return null
  }

  if (isWaitingOnQa(item)) {
    return { tone: 'neutral', iconHref: svgInspection, text: 'Waiting for QA to pick it up' }
  }

  if (item.status === 'Review') {
    return { tone: 'attention', iconHref: svgGitBranch, text: describeMissingPullRequest(row) }
  }

  return item.status === 'Active' ? { tone: 'neutral', iconHref: svgGitBranch, text: describeMissingPullRequest(row) } : null
}
