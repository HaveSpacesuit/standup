import { useCallback, useMemo, useRef, useState } from 'react'
import type { AdoQueryEngine, PullRequestCompletion, PullRequestCompletionOptions, TeamPullRequest } from '../../../ado/queryEngine'
import type { IterationInfo, WorkItemSummary } from '../../../ado/types'
import type { TeamProfile } from '../../../appSettings'
import { getPullRequestTableStep } from '../components/pullRequestTableDisplay'
import type { LoadMergeStrategies } from '../components/CompletePullRequestDialog'
import { getVisibleIdeas, type FinishIdea, type PlacementIdea, type RecoveryLever, type VisibleIdeas } from '../utils/sprintRecovery'
import type { SprintRecovery } from '../utils/sprintRecoveryInput'
import { getFirstName, getMentionCandidates, getMentionCommentContent, type MentionCandidate } from '../utils/sprintRecoveryMention'
import { moveItemsToSprint, reassignItem, type MoveOutcome } from '../utils/sprintRecoveryMoves'
import { findListedPullRequest, pickRecoveryPullRequest } from '../utils/sprintRecoveryPullRequest'
import { toErrorMessage } from './queryErrors'
import { useSprintSnoozes, type SprintSnoozes } from './useSprintSnoozes'

/** A change made from the panel that can still be taken back. */
export type HandledChange = {
  id: number
  /** The lever whose section reports it. */
  lever: RecoveryLever
  /** The items as they were before the change, for the line that reports it. */
  cards: readonly WorkItemSummary[]
  text: string
  /** False for what can't be taken back from here, such as a completed pull request or a posted comment. */
  canUndo: boolean
  status: 'done' | 'undoing'
  undoError?: string
}

export type IdeaProgress = { busy: boolean; error?: string }

/** A pull request read fresh, and whether the signed-in person may complete it from here. */
export type RecoveryPullRequest = {
  pr: TeamPullRequest
  /** The pull request's page in Azure DevOps. */
  url: string
  canComplete: boolean
}

export type SprintRecoveryActions = {
  /** The plan's ideas that aren't resting. */
  ideas: VisibleIdeas
  snoozes: SprintSnoozes
  /** Ideas with a write in flight or one that failed, by idea key. */
  progress: ReadonlyMap<string, IdeaProgress>
  handled: readonly HandledChange[]
  /** The sprint work moves to, or null when the team has no next sprint. */
  nextSprint: IterationInfo | null
  assign: (idea: PlacementIdea, toKey: string) => Promise<void>
  /** Moves items to the next sprint; the outcome says what moved and what didn't. */
  moveToNextSprint: (itemIds: readonly number[], lever: 'stalled' | 'trim') => Promise<MoveOutcome>
  /** Reports something done that can't be taken back, such as a completed pull request, as a line in the lever's section. */
  note: (lever: RecoveryLever, itemIds: readonly number[], text: string) => void
  undo: (id: number) => Promise<void>
  /** Reads the pull request an idea is about, throwing a message that says why when it can't be acted on here. */
  openPullRequest: (itemId: number, kind: FinishIdea['kind']) => Promise<RecoveryPullRequest>
  loadMergeStrategies: LoadMergeStrategies
  completePullRequest: (pr: TeamPullRequest, options: PullRequestCompletionOptions) => Promise<PullRequestCompletion>
  /** Who the review request could go to for an item's pull request, best first, read from the cached pull request list. */
  reviewCandidates: (itemId: number) => Promise<MentionCandidate[]>
  /** The same for a pull request just read fresh. */
  candidatesFor: (itemId: number, pr: TeamPullRequest) => MentionCandidate[]
  /** Posts the review request as a comment on the pull request, then rests the idea so it isn't suggested again at once. */
  mention: (ideaKey: string, pr: TeamPullRequest, candidate: MentionCandidate, text: string) => Promise<void>
}

type UseSprintRecoveryActionsArgs = {
  engine: AdoQueryEngine | null
  team: TeamProfile
  recovery: SprintRecovery | null
  sprint: IterationInfo | null
  nextSprint: IterationInfo | null
  /** Reloads the board after something the board can't patch itself, such as a completed pull request. */
  onRefresh: () => void
}

const EMPTY_VISIBLE: VisibleIdeas = { finish: [], stalled: [], assign: [], rebalance: [], trim: [], noFit: [] }

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

/**
 * What the recovery panel does: the ideas that aren't snoozed, the changes it makes to work items and pull requests, and
 * what it remembers of them. Nothing here is written until a person confirms it, and each change to a work item can be undone.
 */
export function useSprintRecoveryActions({ engine, team, recovery, sprint, nextSprint, onRefresh }: UseSprintRecoveryActionsArgs): SprintRecoveryActions {
  const snoozes = useSprintSnoozes(team.id, sprint?.name, sprint?.finishDate)
  const scope = `${team.id}\n${sprint?.name ?? ''}`
  const [state, setState] = useState<{ scope: string; progress: ReadonlyMap<string, IdeaProgress>; handled: readonly HandledChange[] }>(
    { scope, progress: new Map(), handled: [] },
  )
  const current = state.scope === scope ? state : { scope, progress: new Map<string, IdeaProgress>(), handled: [] as readonly HandledChange[] }
  const undos = useRef(new Map<number, () => Promise<void>>())
  const nextId = useRef(1)
  const scopeRef = useRef(scope)
  scopeRef.current = scope

  const update = useCallback((change: (previous: typeof state) => typeof state) => {
    setState((previous) => change(previous.scope === scopeRef.current ? previous : { scope: scopeRef.current, progress: new Map(), handled: [] }))
  }, [])
  const setProgress = useCallback((key: string, next: IdeaProgress | null) => {
    update((previous) => {
      const progress = new Map(previous.progress)
      if (next) progress.set(key, next)
      else progress.delete(key)
      return { ...previous, progress }
    })
  }, [update])
  const addHandled = useCallback((lever: RecoveryLever, cards: readonly WorkItemSummary[], text: string, undo?: () => Promise<void>) => {
    const id = nextId.current++
    if (undo) undos.current.set(id, undo)
    update((previous) => ({ ...previous, handled: [...previous.handled, { id, lever, cards, text, canUndo: Boolean(undo), status: 'done' }] }))
  }, [update])
  const note = useCallback((lever: RecoveryLever, itemIds: readonly number[], text: string) => {
    addHandled(lever, itemIds.flatMap((id) => recovery?.cards.get(id) ?? []), text)
  }, [addHandled, recovery])

  const ideas = useMemo(
    () => recovery ? getVisibleIdeas(recovery.plan, snoozes.isHidden) : EMPTY_VISIBLE,
    [recovery, snoozes],
  )

  const assign = useCallback(async (idea: PlacementIdea, toKey: string) => {
    const card = recovery?.cards.get(idea.itemId)
    const to = recovery?.identities.get(toKey)
    if (!engine || !recovery || !card || !to) return
    const first = (key: string) => getFirstName(recovery.plan.loads.get(key)?.member.name ?? key)
    setProgress(idea.key, { busy: true })
    try {
      const change = await reassignItem(engine, team, card, to)
      setProgress(idea.key, null)
      addHandled(
        idea.lever,
        [card],
        idea.from ? `Moved from ${first(idea.from)} to ${first(toKey)}` : `Assigned to ${first(toKey)}`,
        change.undo,
      )
    } catch (error) {
      setProgress(idea.key, { busy: false, error: toErrorMessage(error, 'The assignment could not be saved.') })
    }
  }, [addHandled, engine, recovery, setProgress, team])

  const moveToNextSprint = useCallback(async (itemIds: readonly number[], lever: 'stalled' | 'trim'): Promise<MoveOutcome> => {
    const cards = itemIds.flatMap((id) => recovery?.cards.get(id) ?? [])
    if (!engine || !nextSprint || cards.length === 0) {
      throw new Error(nextSprint ? 'Azure DevOps is not connected.' : 'The team has no next sprint to move work to.')
    }
    const outcome = await moveItemsToSprint(engine, team, cards, nextSprint.fullName)
    if (outcome.moved.length > 0) {
      const movedCards = cards.filter((card) => outcome.moved.includes(card.id))
      addHandled(lever, movedCards, `Moved ${plural(movedCards.length, 'item')} to ${nextSprint.name}`, outcome.undo)
    }
    return outcome
  }, [addHandled, engine, nextSprint, recovery, team])

  const undo = useCallback(async (id: number) => {
    const run = undos.current.get(id)
    if (!run) return
    const mark = (status: HandledChange['status'], undoError?: string) => update((previous) => ({
      ...previous,
      handled: previous.handled.map((change) => change.id === id ? { ...change, status, undoError } : change),
    }))
    mark('undoing')
    try {
      await run()
      undos.current.delete(id)
      update((previous) => ({ ...previous, handled: previous.handled.filter((change) => change.id !== id) }))
    } catch (error) {
      mark('done', toErrorMessage(error, 'The change could not be undone.'))
    }
  }, [update])

  const openPullRequest = useCallback(async (itemId: number, kind: FinishIdea['kind']): Promise<RecoveryPullRequest> => {
    const card = recovery?.cards.get(itemId)
    const summary = card ? pickRecoveryPullRequest(card, kind) : null
    if (!engine || !summary) throw new Error('This item no longer has a pull request that needs this. Refresh the board.')
    const inbox = await engine.getTeamPullRequestInbox(team)
    const listed = findListedPullRequest(inbox.items, summary)
    if (!listed) throw new Error(`PR ${summary.id} isn't in the Pull requests list, so it can't be acted on here. Open it in Azure DevOps.`)
    const fresh = await engine.reloadTeamPullRequest(team, listed, { teamId: inbox.teamId, currentUserId: inbox.currentUserId })
    if (!fresh) throw new Error(`PR ${summary.id} is no longer open. Refresh the board.`)
    return { pr: fresh, url: fresh.url, canComplete: Boolean(getPullRequestTableStep(fresh, inbox.currentUserId).canComplete) }
  }, [engine, recovery, team])

  const loadMergeStrategies = useCallback<LoadMergeStrategies>(async (pr, signal) => {
    if (!engine) throw new Error('Azure DevOps is not connected.')
    return engine.getAllowedMergeStrategies(team, pr, signal)
  }, [engine, team])

  const completePullRequest = useCallback(async (pr: TeamPullRequest, options: PullRequestCompletionOptions) => {
    if (!engine) throw new Error('Azure DevOps is not connected.')
    const completion = await engine.completePullRequest(team, pr, options)
    // The Pull requests page reads the same cached list, and the card's own pull request status is reloaded with the board.
    void engine.getTeamPullRequestInbox(team)
      .then((inbox) => engine.reloadTeamPullRequest(team, pr, { teamId: inbox.teamId, currentUserId: inbox.currentUserId }))
      .catch(() => undefined)
    onRefresh()
    return completion
  }, [engine, onRefresh, team])

  const candidatesFor = useCallback((itemId: number, pr: TeamPullRequest): MentionCandidate[] => {
    if (!recovery) return []
    const owner = recovery.items.get(itemId)?.owner
    return getMentionCandidates({
      reviewers: pr.reviewers,
      plan: recovery.plan,
      identities: recovery.identities,
      excludeLaneKeys: owner ? [owner] : [],
      authorId: pr.author?.id,
    })
  }, [recovery])

  const reviewCandidates = useCallback(async (itemId: number): Promise<MentionCandidate[]> => {
    const card = recovery?.cards.get(itemId)
    const summary = card ? pickRecoveryPullRequest(card, 'review') : null
    if (!engine || !summary) return []
    const inbox = await engine.getTeamPullRequestInbox(team)
    const listed = findListedPullRequest(inbox.items, summary)
    return listed ? candidatesFor(itemId, listed) : []
  }, [candidatesFor, engine, recovery, team])

  const mention = useCallback(async (ideaKey: string, pr: TeamPullRequest, candidate: MentionCandidate, text: string) => {
    if (!engine) throw new Error('Azure DevOps is not connected.')
    await engine.addPullRequestComment(team, pr, getMentionCommentContent(text, candidate.name, candidate.id))
    snoozes.cool(ideaKey, `Mentioned ${getFirstName(candidate.name)}`)
  }, [engine, snoozes, team])

  return {
    ideas,
    snoozes,
    progress: current.progress,
    handled: current.handled,
    nextSprint,
    assign,
    moveToNextSprint,
    note,
    undo,
    openPullRequest,
    loadMergeStrategies,
    completePullRequest,
    reviewCandidates,
    candidatesFor,
    mention,
  }
}
