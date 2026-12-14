import { toIdentityKeys, type IdentityRef } from '../../../ado/identity'
import type { CompletedPullRequest } from '../../../ado/completedPullRequestsApi'
import type { TeamPullRequest } from '../../../ado/teamPullRequestInboxApi'
import {
  getItemBlockedReason,
  getPullRequestNextStep,
  type CardTone,
  type NextStep,
  type StepOwner,
} from '../components/developmentCardDisplay'
import { getAssignmentCardStep, isOnlyWaitingForQa, isPlannedForLaterSprint } from '../components/myAssignmentsDisplay'
import { getFirstName } from '../components/standupOrder'
import type { CardChangeDetail } from '../hooks/useAdoHistoryHighlights'
import { groupAssignments, isAssignedToViewer, type AssignmentRow, type AssignmentsViewer } from './myAssignments'

export type StandupNotesInput = {
  rows: readonly AssignmentRow[]
  detailsByItemId: Readonly<Record<number, CardChangeDetail>>
  viewer: AssignmentsViewer
  /** The team, which names who made a change to an item. */
  members: readonly IdentityRef[]
  currentIterationName: string | null
  now: number
  /** The viewer's pull requests the inbox lists, by the work items they link to: they say when the viewer published or pushed. */
  pullRequestsByItemId?: ReadonlyMap<number, readonly TeamPullRequest[]>
  /** The viewer's own pull requests completed since the last working day began, whether or not an item lists them. */
  completedPullRequests?: readonly CompletedPullRequest[]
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
function isOthersMoveToDone(row: AssignmentRow, reason: string, changedBy: string | undefined, viewer: AssignmentsViewer): boolean {
  const movedToDone = row.item.status === 'Done' && reason.startsWith('Moved to ')
  return movedToDone && !(changedBy && viewer.keys.has(changedBy.toLowerCase()))
}

const ASSIGNMENT_REASONS: ReadonlySet<string> = new Set(['Assigned', 'Reassigned'])

/**
 * An assignment that is not work the viewer did: being given an item, or a tester taking one. Only the viewer handing
 * an item on to someone else is.
 */
function isNotOwnHandoff(row: AssignmentRow, reason: string, changedBy: string | undefined, viewer: AssignmentsViewer): boolean {
  const handedOnByViewer = !isAssignedToViewer(row.item, viewer) && Boolean(changedBy && viewer.keys.has(changedBy.toLowerCase()))
  return ASSIGNMENT_REASONS.has(reason) && !handedOnByViewer
}

/** A completion by another team member, which is theirs to report; the viewer's, or one nobody on the team made, is not. */
function isOthersCompletion(completed: CompletedPullRequest, viewer: AssignmentsViewer, members: readonly IdentityRef[]): boolean {
  const keys = toIdentityKeys(completed.closedBy)
  return keys.length > 0
    && !keys.some((key) => viewer.keys.has(key))
    && members.some((member) => toIdentityKeys(member).some((key) => keys.includes(key)))
}

type Moment = { at: number; text: string }

/**
 * What the viewer did to an item yesterday: its own latest change, never a reviewer's vote, a move into Done only
 * when they made it, and an assignment only when they handed the item on. A "PR linked" change is left out when the
 * same PR's publishing is announced instead.
 */
function getItemChangeMoments(
  row: AssignmentRow,
  detail: CardChangeDetail | undefined,
  { viewer, members, startsAt, publishedIds }: { viewer: AssignmentsViewer; members: readonly IdentityRef[]; startsAt: number; publishedIds: ReadonlySet<number> },
): Moment[] {
  const reason = detail?.itemReason
  const at = detail?.itemChangedAt ? Date.parse(detail.itemChangedAt) : Number.NaN
  if (!detail || !reason || !(at >= startsAt)) {
    return []
  }

  if (isOthersMoveToDone(row, reason, detail.itemChangedBy, viewer) || isNotOwnHandoff(row, reason, detail.itemChangedBy, viewer)) {
    return []
  }

  const linked = /^PR (\d+) linked$/.exec(reason)
  if (linked && publishedIds.has(Number(linked[1]))) {
    return []
  }

  const by = getChangerName(detail.itemChangedBy, viewer, members)
  return [{ at, text: by ? `${reason} by ${by}` : reason }]
}

/** The viewer publishing or pushing to their own pull requests since `startsAt`, and which of them they published. */
function getAuthoredPullRequestMoments(pullRequests: readonly TeamPullRequest[] | undefined, startsAt: number) {
  const publishedIds = new Set<number>()
  const moments: Moment[] = []
  for (const pullRequest of pullRequests ?? []) {
    const publishedAt = Date.parse(pullRequest.authorActivity?.publishedAt ?? '')
    if (publishedAt >= startsAt) {
      publishedIds.add(pullRequest.id)
      moments.push({ at: publishedAt, text: `Published PR ${pullRequest.id}` })
    }

    const pushedAt = Date.parse(pullRequest.authorActivity?.pushedAt ?? '')
    if (pushedAt >= startsAt) {
      moments.push({ at: pushedAt, text: `Pushed to PR ${pullRequest.id}` })
    }
  }

  return { publishedIds, moments }
}

function getYesterdayLines({ rows, detailsByItemId, viewer, members, startsAt, pullRequestsByItemId, completedPullRequests = [] }: StandupNotesInput & { startsAt: number }): string[] {
  const completed = completedPullRequests.filter((pullRequest) => Date.parse(pullRequest.closedAt) >= startsAt && !isOthersCompletion(pullRequest, viewer, members))
  const claimed = new Set<number>()
  const lines: Array<{ at: number; id: number; text: string }> = []

  for (const row of rows) {
    const authored = getAuthoredPullRequestMoments(pullRequestsByItemId?.get(row.item.id), startsAt)
    const done = completed.filter((pullRequest) => row.item.linkedPullRequestIds?.includes(pullRequest.id))
    for (const pullRequest of done) {
      claimed.add(pullRequest.id)
    }

    const moments = [
      ...getItemChangeMoments(row, detailsByItemId[row.item.id], { viewer, members, startsAt, publishedIds: authored.publishedIds }),
      ...authored.moments,
      ...done.map((pullRequest) => ({ at: Date.parse(pullRequest.closedAt), text: `Completed PR ${pullRequest.id}` })),
    ].sort((left, right) => left.at - right.at)
    const latest = moments.at(-1)
    if (latest) {
      lines.push({ at: latest.at, id: row.item.id, text: describeLine(row, moments.map((moment) => moment.text).join('; ')) })
    }
  }

  // A completed pull request that no listed item links to still happened, so it gets a line of its own.
  for (const pullRequest of completed) {
    if (!claimed.has(pullRequest.id)) {
      lines.push({ at: Date.parse(pullRequest.closedAt), id: pullRequest.id, text: `- PR ${pullRequest.id} ${pullRequest.title} (Completed)` })
    }
  }

  return lines.sort((left, right) => left.at - right.at || left.id - right.id).map((line) => line.text)
}

/** True when the viewer published one of the pull requests since `startsAt`, which "Yesterday" has already reported. */
function wasPublishedSince(pullRequests: readonly TeamPullRequest[] | undefined, startsAt: number): boolean {
  return (pullRequests ?? []).some((pullRequest) => Date.parse(pullRequest.authorActivity?.publishedAt ?? '') >= startsAt)
}

/**
 * What to do first for each row. An item whose pull request the viewer published since the last working day is already
 * reported under Yesterday, so it is left out unless something is broken or sent back, which is still theirs to fix.
 */
function getTodayLines(
  rows: readonly AssignmentRow[],
  currentIterationName: string | null,
  { pullRequestsByItemId, startsAt }: { pullRequestsByItemId: StandupNotesInput['pullRequestsByItemId']; startsAt: number },
): string[] {
  return rows.flatMap((row) => {
    const [first] = getRowSteps(row, currentIterationName).sort((left, right) => TONE_RANK[left.step.tone] - TONE_RANK[right.step.tone])
    const needsFixing = first?.step.tone === 'critical' || first?.step.tone === 'attention'
    return wasPublishedSince(pullRequestsByItemId?.get(row.item.id), startsAt) && !needsFixing
      ? []
      : [describeLine(row, first ? describeStep(first) : undefined)]
  })
}

/** Items given to the viewer since `startsAt` that are not started: new work they are likely to pick up today. */
function getNewlyAssignedRows(
  rows: readonly AssignmentRow[],
  detailsByItemId: Readonly<Record<number, CardChangeDetail>>,
  startsAt: number,
  currentIterationName: string | null,
): AssignmentRow[] {
  return rows.filter((row) => {
    const detail = detailsByItemId[row.item.id]
    return ASSIGNMENT_REASONS.has(detail?.itemReason ?? '')
      && Date.parse(detail?.itemChangedAt ?? '') >= startsAt
      && !isPlannedForLaterSprint(row.item, currentIterationName)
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
 * The viewer's standup update, drafted from their assignments: what they did since the last working day, what they are
 * doing today, who they are waiting on, and what is blocked. What they did is an item's own latest change (a move into
 * Done only when the viewer made it, an assignment only when they handed the item on), and publishing, pushing to, or
 * completing their pull requests. Reviewers' votes and comments on those pull requests are not listed. Today is what
 * is in their hands, plus items newly given to them and not started; an item whose pull request they published since the
 * last working day is left out of Today unless something needs fixing. An item whose pull requests were all opened
 * since the last working day is not yet waiting on anyone, and neither is one only waiting for QA to pick it up: there
 * is nothing for the developer to chase.
 */
export function getStandupNotes(input: StandupNotesInput): StandupNotes {
  const { rows, currentIterationName, now, detailsByItemId } = input
  const start = getStandupWindowStart(now)
  const byGroup = new Map(groupAssignments(rows, 'move').map((group) => [group.key, group.rows]))
  const isBlocked = (row: AssignmentRow) => row.item.status === 'Blocked'
  const waiting = [
    ...(byGroup.get('waiting') ?? []).filter((row) => !hasOnlyNewPullRequests(row, start.getTime()) && !isOnlyWaitingForQa(row, currentIterationName)),
    ...(byGroup.get('handed') ?? []),
  ]
  const today = [
    ...(byGroup.get('move') ?? []),
    ...(byGroup.get('progress') ?? []),
    ...getNewlyAssignedRows(byGroup.get('next') ?? [], detailsByItemId, start.getTime(), currentIterationName),
  ]
  const blockers = rows.filter(isBlocked).sort((left, right) => left.item.id - right.item.id)

  const sections: StandupNotesSection[] = [
    { heading: 'Yesterday', lines: getYesterdayLines({ ...input, startsAt: start.getTime() }) },
    { heading: 'Today', lines: getTodayLines(today, currentIterationName, { pullRequestsByItemId: input.pullRequestsByItemId, startsAt: start.getTime() }) },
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
