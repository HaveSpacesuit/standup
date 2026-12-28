import type { TeamProfile } from '../../../appSettings'
import type { IdentityRef } from '../../../ado/identity'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { BacklogBug, TeamMember } from '../../../ado/types'
import { isWorkItemWriteAccessError, sameFieldValue } from '../../../ado/workItemUpdateApi'
import { undoSavedChanges } from './undoSavedChanges'

export type CommitPick = { bug: BacklogBug; owner?: TeamMember }

export type CommitOutcome = {
  committed: number[]
  failed: Array<{ id: number; message: string }>
  /** Bugs never tried because Azure DevOps refused a write, where trying more cannot help. */
  skipped: number[]
  undo: () => Promise<void>
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : 'Azure DevOps could not save the change.'

/**
 * Moves each bug into the sprint and, when it has an owner other than its assignee, assigns it, one save per bug.
 * Nothing is saved for a bug whose sprint, assignee, state or estimate changed since the backlog was read.
 */
export async function commitBugsToSprint(
  engine: Pick<AdoQueryEngine, 'updateWorkItem'>,
  team: Pick<TeamProfile, 'orgName' | 'projectName'>,
  picks: readonly CommitPick[],
  targetPath: string,
): Promise<CommitOutcome> {
  const saved: Array<{ label: string; undo: () => Promise<void> }> = []
  const outcome: CommitOutcome = { committed: [], failed: [], skipped: [], undo: () => undoSavedChanges(saved) }
  const bulk = picks.length > 1
  let denied = false
  for (const { bug, owner } of picks) {
    if (denied) {
      outcome.skipped.push(bug.id)
      continue
    }
    const previousPath = bug.iterationPath
    if (!previousPath) {
      outcome.failed.push({ id: bug.id, message: `#${bug.id} has no iteration to move it from, so it was left as it is.` })
      continue
    }
    const assignee: IdentityRef | undefined = owner ? { id: owner.id, displayName: owner.displayName, uniqueName: owner.uniqueName, imageUrl: owner.imageUrl } : undefined
    const reassign = assignee && !sameFieldValue('assignedTo', bug.assignedTo, assignee)
    if (reassign && !assignee.uniqueName?.trim()) {
      outcome.failed.push({ id: bug.id, message: `${assignee.displayName ?? 'This developer'} has no Azure DevOps account identifier, so #${bug.id} was left as it is.` })
      continue
    }
    try {
      const changes = reassign ? { iterationPath: targetPath, assignedTo: assignee } : { iterationPath: targetPath }
      await engine.updateWorkItem(
        team,
        bug.id,
        changes,
        { iterationPath: previousPath, assignedTo: bug.assignedTo, state: bug.state, effort: bug.effort },
        { preconditions: { requireUnchanged: true }, bulk },
      )
      outcome.committed.push(bug.id)
      saved.push({
        label: `#${bug.id}`,
        undo: async () => {
          const restore = reassign ? { iterationPath: previousPath, assignedTo: bug.assignedTo ?? null } : { iterationPath: previousPath }
          await engine.updateWorkItem(team, bug.id, restore, changes, { bulk: saved.length > 1 })
        },
      })
    } catch (error) {
      outcome.failed.push({ id: bug.id, message: messageOf(error) })
      denied = isWorkItemWriteAccessError(error)
    }
  }
  return outcome
}
