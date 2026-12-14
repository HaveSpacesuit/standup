import { toIdentityKeys, type IdentityRef } from '../../../ado/identity'
import {
  getItemBlockedReason,
  getPullRequestNextStep,
  type CardTone,
  type NextStep,
  type StepOwner,
} from '../components/developmentCardDisplay'
import { getAssignmentCardStep } from '../components/myAssignmentsDisplay'
import { getFirstName } from '../components/standupOrder'
import type { CardChangeDetail } from '../hooks/useAdoHistoryHighlights'
import { groupAssignments, type AssignmentRow, type AssignmentsViewer } from './myAssignments'

export type StandupNotesInput = {
  rows: readonly AssignmentRow[]
  detailsByItemId: Readonly<Record<number, CardChangeDetail>>
  viewer: AssignmentsViewer
  /** The team, which names who made a change to an item. */
  members: readonly IdentityRef[]
  currentIterationName: string | null
  now: number
}

export type StandupNotesSection = {
  heading: 'Yesterday' | 'Today' | 'Waiting on' | 'Blockers'
  lines: string[]
}

export type StandupNotes = {
  /** Where "Yesterday" starts, as a phrase after "since": "yesterday", or the weekday of the last working day. */
  since: string
  sections: StandupNotesSection[]
}

const NOTHING = '- Nothing'

/** The start of the last working day before `now`: yesterday, or the Friday before a weekend. */
export function getStandupWindowStart(now: number): Date {
  const today = new Date(now)
  const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  while (start.getDay() === 0 || start.getDay() === 6) {
    start.setDate(start.getDate() - 1)
  }

  return start
}

function describeWindowStart(start: Date, now: number): string {
  const today = new Date(now)
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  return start.getTime() === yesterday.getTime() ? 'yesterday' : start.toLocaleDateString([], { weekday: 'long' })
}

type RowStep = { step: NextStep; pullRequestId?: number }

// The first step of the most urgent tone is the one to do first.
const TONE_RANK: Record<CardTone, number> = { critical: 0, attention: 1, positive: 2, neutral: 3 }

function getRowSteps(row: AssignmentRow, currentIterationName: string | null): RowStep[] {
  const card = getAssignmentCardStep(row, currentIterationName)
  const pullRequests = row.openPullRequests.flatMap((pullRequest) => {
    const step = getPullRequestNextStep(pullRequest)
    return step ? [{ step, pullRequestId: pullRequest.id }] : []
  })
  return card ? [{ step: card }, ...pullRequests] : pullRequests
}

function describeStep({ step, pullRequestId }: RowStep): string {
  return pullRequestId === undefined ? step.text : `${step.text}, PR ${pullRequestId}`
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1)
}

function getOwnerLabel(owner: StepOwner): string {
  switch (owner.kind) {
    case 'pipeline':
      return 'Pipeline'
    case 'reviewers':
      return 'Reviewers'
    case 'person':
      return owner.identity.displayName ? getFirstName(owner.identity.displayName) : owner.identity.uniqueName?.split('@')[0] ?? 'Someone'
  }
}

function describeLine(row: AssignmentRow, detail: string | undefined): string {
  return `- ${row.item.id} ${row.item.title}${detail ? ` (${detail})` : ''}`
}

/** The team member who made a change, by first name; null for the viewer, or someone who is not on the team. */
function getChangerName(changedBy: string | undefined, viewer: AssignmentsViewer, members: readonly IdentityRef[]): string | null {
  if (!changedBy) {
    return null
  }

  const key = changedBy.toLowerCase()
  if (viewer.keys.has(key)) {
    return null
  }

  const member = members.find((candidate) => toIdentityKeys(candidate).includes(key))
  return member?.displayName ? getFirstName(member.displayName) : null
}

/** A move into Done someone else made, such as QA finishing testing, which is theirs to report and not the viewer's. */
function isOthersMoveToDone(row: AssignmentRow, detail: CardChangeDetail, viewer: AssignmentsViewer): boolean {
  const movedToDone = row.item.status === 'Done' && Boolean(detail.reason?.startsWith('Moved to '))
  return movedToDone && !(detail.changedBy && viewer.keys.has(detail.changedBy.toLowerCase()))
}

function getYesterdayLines({ rows, detailsByItemId, viewer, members, startsAt }: StandupNotesInput & { startsAt: number }): string[] {
  return rows
    .flatMap((row) => {
      const detail = detailsByItemId[row.item.id]
      const changedAt = detail?.changedAt ? Date.parse(detail.changedAt) : Number.NaN
      return detail?.reason && changedAt >= startsAt && !isOthersMoveToDone(row, detail, viewer) ? [{ row, detail, changedAt }] : []
    })
    .sort((left, right) => left.changedAt - right.changedAt || left.row.item.id - right.row.item.id)
    .map(({ row, detail }) => {
      const by = getChangerName(detail.changedBy, viewer, members)
      return describeLine(row, by ? `${detail.reason} by ${by}` : detail.reason)
    })
}

function getTodayLines(rows: readonly AssignmentRow[], currentIterationName: string | null): string[] {
  return rows.map((row) => {
    const [first] = getRowSteps(row, currentIterationName).sort((left, right) => TONE_RANK[left.step.tone] - TONE_RANK[right.step.tone])
    return describeLine(row, first ? describeStep(first) : undefined)
  })
}

/** True when every open pull request was opened since `startsAt`, which is too soon to call the item waiting on anyone. */
function hasOnlyNewPullRequests(row: AssignmentRow, startsAt: number): boolean {
  return row.openPullRequests.length > 0 && row.openPullRequests.every((pullRequest) => Date.parse(pullRequest.recentActivityAt ?? '') >= startsAt)
}

function getWaitingLines(rows: readonly AssignmentRow[], currentIterationName: string | null): string[] {
  return rows.map((row) => {
    const steps = getRowSteps(row, currentIterationName)
    const owned = steps.flatMap((entry) => (entry.step.owner ? [`${getOwnerLabel(entry.step.owner)}: ${lowerFirst(describeStep(entry))}`] : []))
    // With nobody named, the first step is still more to the point than a bare title.
    const parts = owned.length > 0 ? owned : steps.slice(0, 1).map(describeStep)
    return describeLine(row, parts.join('; ') || undefined)
  })
}

/**
 * The viewer's standup update, drafted from their assignments: what changed since the last working day, what they are
 * doing today, who they are waiting on, and what is blocked. A change is listed from the item's latest tracked change
 * only, and a move to Done only when the viewer made it. An item whose pull requests were all opened since the last
 * working day is not yet waiting on anyone.
 */
export function getStandupNotes(input: StandupNotesInput): StandupNotes {
  const { rows, currentIterationName, now } = input
  const start = getStandupWindowStart(now)
  const byGroup = new Map(groupAssignments(rows, 'move').map((group) => [group.key, group.rows]))
  const isBlocked = (row: AssignmentRow) => row.item.status === 'Blocked'
  const waiting = [
    ...(byGroup.get('waiting') ?? []).filter((row) => !hasOnlyNewPullRequests(row, start.getTime())),
    ...(byGroup.get('handed') ?? []),
  ]
  const blockers = rows.filter(isBlocked).sort((left, right) => left.item.id - right.item.id)

  const sections: StandupNotesSection[] = [
    { heading: 'Yesterday', lines: getYesterdayLines({ ...input, startsAt: start.getTime() }) },
    { heading: 'Today', lines: getTodayLines([...(byGroup.get('move') ?? []), ...(byGroup.get('progress') ?? [])], currentIterationName) },
    { heading: 'Waiting on', lines: getWaitingLines(waiting.filter((row) => !isBlocked(row)), currentIterationName) },
    { heading: 'Blockers', lines: blockers.map((row) => describeLine(row, getItemBlockedReason(row.item))) },
  ]

  return {
    since: describeWindowStart(start, now),
    sections: sections.map((section) => (section.lines.length > 0 ? section : { ...section, lines: [NOTHING] })),
  }
}

/** The notes as plain text: each heading, then its lines, with a blank line between sections. */
export function formatStandupNotes(notes: StandupNotes): string {
  return notes.sections.map((section) => `${section.heading}\n${section.lines.join('\n')}`).join('\n\n')
}
