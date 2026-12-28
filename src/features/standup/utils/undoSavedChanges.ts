import { toErrorMessage } from '../hooks/queryErrors'

/** Attempts every confirmed write independently, even if a later edit prevents one from being undone. */
export async function undoSavedChanges(changes: readonly { label: string; undo: () => Promise<void> }[]): Promise<void> {
  const failures: string[] = []
  for (const { label, undo } of changes) {
    try {
      await undo()
    } catch (error) {
      failures.push(`${label}: ${toErrorMessage(error, 'Azure DevOps could not undo this change.')}`)
    }
  }
  if (failures.length) {
    throw new Error(`Could not undo ${failures.length} of ${changes.length} changes. ${failures.join(' ')}`)
  }
}
