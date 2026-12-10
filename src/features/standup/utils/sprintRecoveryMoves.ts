import type { TeamProfile } from '../../../appSettings'
import type { IdentityRef } from '../../../ado/identity'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { WorkItemSummary } from '../../../ado/types'
import { isWorkItemWriteAccessError } from '../../../ado/workItemUpdateApi'

type MoveTeam = Pick<TeamProfile, 'orgName' | 'projectName'>
type MoveEngine = Pick<AdoQueryEngine, 'updateWorkItem'>

/** A change that went through, and how to put it back. */
export type UndoableChange = {
  /** Puts the item back unless someone changed it since; throws with the reason when it can't. */
  undo: () => Promise<void>
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Azure DevOps could not save the change.'
}

function stateGuard(card: WorkItemSummary) {
  // A card that moved on since the plan was made is left alone rather than handed to someone mid-way.
  return card.state ? { stateIn: [card.state] } : undefined
}

/**
 * Hands an item to a developer. Nothing is saved if someone assigned or moved it since the board loaded it; the board
 * shows the item as it is now instead.
 */
export async function reassignItem(
  engine: MoveEngine,
  team: MoveTeam,
  card: WorkItemSummary,
  to: IdentityRef,
): Promise<UndoableChange> {
  if (!to.uniqueName?.trim()) {
    throw new Error('This developer has no Azure DevOps account identifier. Refresh team members before assigning work.')
  }
  // What the board shows is what must still hold, so someone else's change in the meantime isn't overwritten.
  const previous = card.assignedTo ?? null
  await engine.updateWorkItem(
    team,
    card.id,
    { assignedTo: to },
    previous ? { assignedTo: previous } : { assignedTo: undefined },
    { preconditions: stateGuard(card) },
  )
  return {
    undo: async () => {
      await engine.updateWorkItem(team, card.id, { assignedTo: previous }, { assignedTo: to })
    },
  }
}

export type MoveOutcome = UndoableChange & {
  moved: number[]
  failed: Array<{ id: number; message: string }>
  /** Items never tried because Azure DevOps refused the first write, where trying more cannot help. */
  skipped: number[]
}

/** Moves items to another sprint by changing only their Iteration Path. Each is saved on its own, so one that changed doesn't hold up the rest. */
export async function moveItemsToSprint(
  engine: MoveEngine,
  team: MoveTeam,
  cards: readonly WorkItemSummary[],
  targetPath: string,
): Promise<MoveOutcome> {
  const moved: WorkItemSummary[] = []
  const failed: Array<{ id: number; message: string }> = []
  const skipped: number[] = []
  const bulk = cards.length > 1
  let denied = false
  for (const card of cards) {
    if (denied) {
      skipped.push(card.id)
      continue
    }
    if (!card.iterationPath) {
      failed.push({ id: card.id, message: `#${card.id} has no sprint to move it from, so it was left as it is.` })
      continue
    }
    try {
      await engine.updateWorkItem(team, card.id, { iterationPath: targetPath }, { iterationPath: card.iterationPath }, { preconditions: stateGuard(card), bulk })
      moved.push(card)
    } catch (error) {
      failed.push({ id: card.id, message: messageOf(error) })
      denied = isWorkItemWriteAccessError(error)
    }
  }

  return {
    moved: moved.map((card) => card.id),
    failed,
    skipped,
    undo: async () => {
      const problems: string[] = []
      for (const card of moved) {
        try {
          await engine.updateWorkItem(team, card.id, { iterationPath: card.iterationPath }, { iterationPath: targetPath }, { bulk: moved.length > 1 })
        } catch (error) {
          problems.push(messageOf(error))
        }
      }
      if (problems.length > 0) {
        throw new Error(problems.length === moved.length && problems.length === 1 ? problems[0] : `${problems.length} of ${moved.length} items could not be moved back. ${problems[0]}`)
      }
    },
  }
}
