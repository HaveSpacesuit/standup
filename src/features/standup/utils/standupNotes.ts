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

export type StandupHeading = 'Yesterday' | 'Today' | 'Waiting on' | 'Blockers'

/** One thing worth saying about an item. Its plain text, which the copied notes use, comes from formatStandupChip. */
export type StandupChip =
  | { kind: 'pr'; event: 'published' | 'pushed' | 'completed'; pullRequestId: number }
  | { kind: 'ref'; pullRequestId: number }
  | { kind: 'state'; state: string; by?: string }
  | { kind: 'note'; text: string; by?: string }
  | { kind: 'step'; tone: CardTone; text: string }
  | { kind: 'blocked'; text: string }

export type StandupEntry = {
  /** Stable across redraws, so a line left out of the copy stays out. */
  key: string
  /** Null for a completed pull request that no listed work item links to. */
  id: number | null
  title: string
  workItemType?: string
  workItemIconUrl?: string
  /** Each part is a clause joined to the next with "; ", and chips within a part are joined with ", ". */
  parts: StandupChip[][]
}

export type StandupGroupKey =
  | 'completed' | 'published' | 'pushed' | 'other'
  | 'fix' | 'wrap' | 'start'
  | 'reviewers' | 'pipeline' | 'person' | 'unowned'
  | 'blocked'

export type StandupGroup = {
  key: StandupGroupKey
  /** The sub-label: an activity, or for a person the name of who is being waited on. */
  label: string
  entries: StandupEntry[]
}

export type StandupNotesSection = {
  heading: StandupHeading
  groups: StandupGroup[]
}

export type StandupNotes = {
  /** Where "Yesterday" starts, as a phrase after "since": "yesterday", or the weekday of the last working day. */
  since: string
  sections: StandupNotesSection[]
}

const NOTHING = '- Nothing'

const GROUP_LABELS: Record<Exclude<StandupGroupKey, 'person'>, string> = {
  completed: 'Completed',
  published: 'Published PRs',
  pushed: 'Pushed changes',
  other: 'Other updates',
  fix: 'Fix first',
  wrap: 'Wrap up',
  start: 'Start',
  reviewers: 'Reviewers',
  pipeline: 'Pipeline',
  unowned: 'Other',
  blocked: 'Blocked',
}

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

function stepChips({ step, pullRequestId }: RowStep): StandupChip[] {
  const chips: StandupChip[] = [{ kind: 'step', tone: step.tone, text: step.text }]
  return pullRequestId === undefined ? chips : [...chips, { kind: 'ref', pullRequestId }]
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

function makeEntry(row: AssignmentRow, group: string, parts: StandupChip[][]): StandupEntry {
  const { id, title, workItemType, workItemIconUrl } = row.item
  return { key: `${group}:${id}`, id, title, workItemType, workItemIconUrl, parts }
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

type Moment = { at: number; chip: StandupChip; event: 'change' | 'done' | 'published' | 'pushed' | 'completed' }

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

  const by = getChangerName(detail.itemChangedBy, viewer, members) ?? undefined
  const moved = /^Moved to (.+)$/.exec(reason)
  const chip: StandupChip = moved ? { kind: 'state', state: moved[1], by } : { kind: 'note', text: reason, by }
  return [{ at, chip, event: moved && row.item.status === 'Done' ? 'done' : 'change' }]
}

/** The viewer publishing or pushing to their own pull requests since `startsAt`, and which of them they published. */
function getAuthoredPullRequestMoments(pullRequests: readonly TeamPullRequest[] | undefined, startsAt: number) {
  const publishedIds = new Set<number>()
  const moments: Moment[] = []
  for (const pullRequest of pullRequests ?? []) {
    const publishedAt = Date.parse(pullRequest.authorActivity?.publishedAt ?? '')
    if (publishedAt >= startsAt) {
      publishedIds.add(pullRequest.id)
      moments.push({ at: publishedAt, chip: { kind: 'pr', event: 'published', pullRequestId: pullRequest.id }, event: 'published' })
    }

    const pushedAt = Date.parse(pullRequest.authorActivity?.pushedAt ?? '')
    if (pushedAt >= startsAt) {
      moments.push({ at: pushedAt, chip: { kind: 'pr', event: 'pushed', pullRequestId: pullRequest.id }, event: 'pushed' })
    }
  }

  return { publishedIds, moments }
}

/** The group an item's moments put it in: finishing work outranks publishing, which outranks pushing, which outranks the rest. */
function getYesterdayGroupKey(moments: readonly Moment[]): StandupGroupKey {
  const has = (...events: Moment['event'][]) => moments.some((moment) => events.includes(moment.event))
  if (has('completed', 'done')) {
    return 'completed'
  }

  return has('published') ? 'published' : has('pushed') ? 'pushed' : 'other'
}

const YESTERDAY_GROUPS: readonly StandupGroupKey[] = ['completed', 'published', 'pushed', 'other']

function getYesterdayGroups({ rows, detailsByItemId, viewer, members, startsAt, pullRequestsByItemId, completedPullRequests = [] }: StandupNotesInput & { startsAt: number }): StandupGroup[] {
  const completed = completedPullRequests.filter((pullRequest) => Date.parse(pullRequest.closedAt) >= startsAt && !isOthersCompletion(pullRequest, viewer, members))
  const claimed = new Set<number>()
  const found: Array<{ at: number; id: number; group: StandupGroupKey; entry: (group: StandupGroupKey) => StandupEntry }> = []

  for (const row of rows) {
    const authored = getAuthoredPullRequestMoments(pullRequestsByItemId?.get(row.item.id), startsAt)
    const done = completed.filter((pullRequest) => row.item.linkedPullRequestIds?.includes(pullRequest.id))
    for (const pullRequest of done) {
      claimed.add(pullRequest.id)
    }

    const moments: Moment[] = [
      ...getItemChangeMoments(row, detailsByItemId[row.item.id], { viewer, members, startsAt, publishedIds: authored.publishedIds }),
      ...authored.moments,
      ...done.map((pullRequest): Moment => ({ at: Date.parse(pullRequest.closedAt), chip: { kind: 'pr', event: 'completed', pullRequestId: pullRequest.id }, event: 'completed' })),
    ].sort((left, right) => left.at - right.at)
    const latest = moments.at(-1)
    if (latest) {
      found.push({
        at: latest.at,
        id: row.item.id,
        group: getYesterdayGroupKey(moments),
        entry: (group) => makeEntry(row, `Yesterday/${group}`, moments.map((moment) => [moment.chip])),
      })
    }
  }

  // A completed pull request that no listed item links to still happened, so it gets an entry of its own.
  for (const pullRequest of completed) {
    if (!claimed.has(pullRequest.id)) {
      found.push({
        at: Date.parse(pullRequest.closedAt),
        id: pullRequest.id,
        group: 'completed',
        entry: (group) => ({
          key: `Yesterday/${group}:pr${pullRequest.id}`,
          id: null,
          title: pullRequest.title,
          parts: [[{ kind: 'pr', event: 'completed', pullRequestId: pullRequest.id }]],
        }),
      })
    }
  }

  found.sort((left, right) => left.at - right.at || left.id - right.id)
  return YESTERDAY_GROUPS.flatMap((key) => {
    const entries = found.filter((entry) => entry.group === key).map((entry) => entry.entry(key))
    return entries.length > 0 ? [{ key, label: GROUP_LABELS[key as keyof typeof GROUP_LABELS], entries }] : []
  })
}

/** True when the viewer published one of the pull requests since `startsAt`, which "Yesterday" has already reported. */
function wasPublishedSince(pullRequests: readonly TeamPullRequest[] | undefined, startsAt: number): boolean {
  return (pullRequests ?? []).some((pullRequest) => Date.parse(pullRequest.authorActivity?.publishedAt ?? '') >= startsAt)
}

/**
 * What to do first for each row, grouped: what is broken or sent back, what is left to finish, and what has not been
 * started. An item whose pull request the viewer published since the last working day is already reported under
 * Yesterday, so it is left out unless something is broken or sent back, which is still theirs to fix.
 */
function getTodayGroups(
  { working, starting }: { working: readonly AssignmentRow[]; starting: readonly AssignmentRow[] },
  currentIterationName: string | null,
  { pullRequestsByItemId, startsAt }: { pullRequestsByItemId: StandupNotesInput['pullRequestsByItemId']; startsAt: number },
): StandupGroup[] {
  const entries: Record<'fix' | 'wrap' | 'start', StandupEntry[]> = { fix: [], wrap: [], start: [] }
  const rows = [...working.map((row) => ({ row, notStarted: false })), ...starting.map((row) => ({ row, notStarted: true }))]
  for (const { row, notStarted } of rows) {
    const [first] = getRowSteps(row, currentIterationName).sort((left, right) => TONE_RANK[left.step.tone] - TONE_RANK[right.step.tone])
    const needsFixing = first?.step.tone === 'critical' || first?.step.tone === 'attention'
    if (wasPublishedSince(pullRequestsByItemId?.get(row.item.id), startsAt) && !needsFixing) {
      continue
    }

    // A missing pull request is the one attention step that is not a fix: it is the work still to finish.
    const mustFix = first?.step.tone === 'critical' || (first?.step.tone === 'attention' && first.pullRequestId !== undefined)
    const key = mustFix ? 'fix' : notStarted ? 'start' : 'wrap'
    entries[key].push(makeEntry(row, `Today/${key}`, first ? [stepChips(first)] : []))
  }

  return (['fix', 'wrap', 'start'] as const).flatMap((key) => (entries[key].length > 0 ? [{ key, label: GROUP_LABELS[key], entries: entries[key] }] : []))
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

const WAITING_GROUP_ORDER: Record<'reviewers' | 'pipeline' | 'person' | 'unowned', number> = { reviewers: 0, pipeline: 1, person: 2, unowned: 3 }

/** Who each item waits on: an item waiting on several owners is listed under each, with only what that owner holds up. */
function getWaitingGroups(rows: readonly AssignmentRow[], currentIterationName: string | null): StandupGroup[] {
  const groups = new Map<string, StandupGroup>()
  const add = (key: StandupGroup['key'], label: string, row: AssignmentRow, steps: readonly RowStep[]) => {
    const id = key === 'person' ? `person:${label}` : key
    const group = groups.get(id) ?? { key, label, entries: [] }
    group.entries.push(makeEntry(row, `Waiting on/${id}`, steps.map(stepChips)))
    groups.set(id, group)
  }

  for (const row of rows) {
    const steps = getRowSteps(row, currentIterationName)
    const owners = new Map<string, { key: StandupGroup['key']; steps: RowStep[] }>()
    for (const entry of steps) {
      if (entry.step.owner) {
        const label = getOwnerLabel(entry.step.owner)
        owners.set(label, owners.get(label) ?? { key: entry.step.owner.kind, steps: [] })
        owners.get(label)?.steps.push(entry)
      }
    }

    if (owners.size === 0) {
      // With nobody named, the first step is still more to the point than a bare title.
      add('unowned', GROUP_LABELS.unowned, row, steps.slice(0, 1))
    }

    for (const [label, owner] of owners) {
      add(owner.key, label, row, owner.steps)
    }
  }

  return [...groups.values()].sort((left, right) => WAITING_GROUP_ORDER[left.key as keyof typeof WAITING_GROUP_ORDER] - WAITING_GROUP_ORDER[right.key as keyof typeof WAITING_GROUP_ORDER])
}

/**
 * The viewer's standup update, drafted from their assignments: what they did since the last working day, what they are
 * doing today, who they are waiting on, and what is blocked. What they did is an item's own latest change (a move into
 * Done only when the viewer made it, an assignment only when they handed the item on), and publishing, pushing to, or
 * completing their pull requests. Reviewers' votes and comments on those pull requests are not listed. Today is what
 * is in their hands, plus items newly given to them and not started; an item whose pull request they published since the
 * last working day is left out of Today unless something needs fixing. An item whose pull requests were all opened
 * since the last working day is not yet waiting on anyone, and neither is one only waiting for QA to pick it up: there
 * is nothing for the developer to chase. Each section is grouped by kind of activity, so the notes read the way they
 * are spoken.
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
  const today = {
    working: [...(byGroup.get('move') ?? []), ...(byGroup.get('progress') ?? [])],
    starting: getNewlyAssignedRows(byGroup.get('next') ?? [], detailsByItemId, start.getTime(), currentIterationName),
  }
  const blockers = rows.filter(isBlocked).sort((left, right) => left.item.id - right.item.id)
  const blockedEntries = blockers.map((row) => makeEntry(row, 'Blockers/blocked', [[{ kind: 'blocked', text: getItemBlockedReason(row.item) }]]))

  return {
    since: describeWindowStart(start, now),
    sections: [
      { heading: 'Yesterday', groups: getYesterdayGroups({ ...input, startsAt: start.getTime() }) },
      { heading: 'Today', groups: getTodayGroups(today, currentIterationName, { pullRequestsByItemId: input.pullRequestsByItemId, startsAt: start.getTime() }) },
      { heading: 'Waiting on', groups: getWaitingGroups(waiting.filter((row) => !isBlocked(row)), currentIterationName) },
      { heading: 'Blockers', groups: blockedEntries.length > 0 ? [{ key: 'blocked', label: GROUP_LABELS.blocked, entries: blockedEntries }] : [] },
    ],
  }
}

export const PULL_REQUEST_VERBS = { published: 'Published', pushed: 'Pushed to', completed: 'Completed' } as const

/** A chip as it reads in the copied notes. */
export function formatStandupChip(chip: StandupChip): string {
  switch (chip.kind) {
    case 'pr':
      return `${PULL_REQUEST_VERBS[chip.event]} PR ${chip.pullRequestId}`
    case 'ref':
      return `PR ${chip.pullRequestId}`
    case 'state':
      return `Moved to ${chip.state}${chip.by ? ` by ${chip.by}` : ''}`
    case 'note':
      return `${chip.text}${chip.by ? ` by ${chip.by}` : ''}`
    case 'step':
    case 'blocked':
      return chip.text
  }
}

/** One entry as a line of the copied notes: the work item, its title, and what happened in brackets. */
export function formatStandupEntry(entry: StandupEntry): string {
  const details = entry.parts.map((part) => part.map(formatStandupChip).join(', ')).join('; ')
  return `- ${entry.id === null ? '' : `${entry.id} `}${entry.title}${details ? ` (${details})` : ''}`
}

/**
 * The notes as plain text: each heading, then its groups under their sub-labels (blockers need none), with a blank
 * line between sections. Entries whose keys are in `leftOut` are omitted, and a section left empty reads as nothing.
 */
export function formatStandupNotes(notes: StandupNotes, leftOut: ReadonlySet<string> = new Set()): string {
  return notes.sections
    .map((section) => {
      const groups = section.groups
        .map((group) => ({ ...group, entries: group.entries.filter((entry) => !leftOut.has(entry.key)) }))
        .filter((group) => group.entries.length > 0)
      const lines = groups.length === 0
        ? [NOTHING]
        : groups.flatMap((group) => [...(section.heading === 'Blockers' ? [] : [`${group.label}:`]), ...group.entries.map(formatStandupEntry)])
      return `${section.heading}\n${lines.join('\n')}`
    })
    .join('\n\n')
}
