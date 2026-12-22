import { toIdentityKeys, type IdentityRef } from '../../../ado/identity'
import type { TeamPullRequestReviewer } from '../../../ado/teamPullRequestInboxApi'
import type { LoadLabel, RecoveryPlan } from './sprintRecovery'

/** A reviewer the board could ask: on the team's board, hasn't voted, and not the author. */
export type MentionCandidate = {
  /** The reviewer's Azure DevOps identity ID, which a comment's @mention is written with. */
  id: string
  name: string
  laneKey: string
  label: LoadLabel | null
  outToday: boolean
}

const LABEL_RANK: Record<LoadLabel, number> = { 'wrapping-up': 0, 'has-room': 1, 'full-plate': 3 }
const STEADY_RANK = 2

function rankOf(candidate: MentionCandidate): number {
  // Someone who is out can't answer, so they go last whatever their load.
  return (candidate.outToday ? 10 : 0) + (candidate.label ? LABEL_RANK[candidate.label] : STEADY_RANK)
}

type CandidateArgs = {
  reviewers: readonly TeamPullRequestReviewer[]
  plan: RecoveryPlan
  identities: ReadonlyMap<string, IdentityRef>
  /** The PR's author, or the item's owner: never asked to review their own work. */
  excludeLaneKeys?: readonly string[]
  authorId?: string
}

/**
 * Who could be asked to review, best first: people from the team's lanes who haven't voted, preferring those wrapping up
 * or with room, and leaving anyone who is out for last.
 */
export function getMentionCandidates({ reviewers, plan, identities, excludeLaneKeys = [], authorId }: CandidateArgs): MentionCandidate[] {
  const laneByIdentity = new Map<string, string>()
  for (const [laneKey, identity] of identities) {
    for (const key of toIdentityKeys(identity)) laneByIdentity.set(key, laneKey)
  }

  const candidates: MentionCandidate[] = []
  const seen = new Set<string>()
  for (const reviewer of reviewers) {
    if (reviewer.isContainer || reviewer.vote !== 0 || !reviewer.id) continue
    if (authorId && reviewer.id.toLowerCase() === authorId.toLowerCase()) continue
    const laneKey = toIdentityKeys({ id: reviewer.id, displayName: reviewer.displayName, uniqueName: reviewer.uniqueName })
      .map((key) => laneByIdentity.get(key))
      .find((key): key is string => key !== undefined)
    if (!laneKey || seen.has(laneKey) || excludeLaneKeys.includes(laneKey)) continue
    const load = plan.loads.get(laneKey)
    if (!load) continue
    seen.add(laneKey)
    candidates.push({
      id: reviewer.id,
      name: reviewer.displayName ?? load.member.name,
      laneKey,
      label: load.label,
      outToday: load.member.outToday,
    })
  }
  return candidates
    .map((candidate, index) => ({ candidate, index }))
    .sort((a, b) => rankOf(a.candidate) - rankOf(b.candidate) || a.index - b.index)
    .map(({ candidate }) => candidate)
}

/** "Alex" from "Alex Smith" or "Smith, Alex". */
export function getFirstName(name: string): string {
  const trimmed = name.trim()
  const afterComma = trimmed.includes(',') ? trimmed.slice(trimmed.indexOf(',') + 1).trim() : trimmed
  return afterComma.split(/\s+/)[0] || trimmed
}

export function getDefaultMentionText(name: string): string {
  return `@${getFirstName(name)}, this PR is waiting on a review. Can you prioritize it?`
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The @mention of this person in the text, written with their full name or first name; null when it has none. */
export function findMention(text: string, name: string): { start: number; end: number } | null {
  for (const spelling of [name.trim(), getFirstName(name)]) {
    if (!spelling) continue
    // A longer name must not match inside it: "@Alex" is not a mention of Alexander.
    const match = new RegExp(`@${escapeRegExp(spelling)}(?![\\p{L}\\p{N}_])`, 'iu').exec(text)
    if (match) return { start: match.index, end: match.index + match[0].length }
  }
  return null
}

/**
 * What is posted to the pull request: the text with the person's @name written as Azure DevOps' @<identity ID> mention,
 * which is the one place the mention format is decided.
 */
export function getMentionCommentContent(text: string, name: string, id: string): string {
  const mention = findMention(text, name)
  if (!mention) return text
  return `${text.slice(0, mention.start)}@<${id}>${text.slice(mention.end)}`
}
