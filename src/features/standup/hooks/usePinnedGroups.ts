import { useMemo, useState } from 'react'
import { getPendingMoves, trackGroupPins, type AssignmentGrouping, type AssignmentRow } from '../utils/myAssignments'

/**
 * Holds a row in its group after an edit changes where it belongs, until the next refresh, so it stays where the user
 * is working. `pins` maps a held row to the group it stays in, and `pendingMoves` to the group it moves to.
 */
export function usePinnedGroups(rows: readonly AssignmentRow[], grouping: AssignmentGrouping, syncKey: number | null, loading: boolean) {
  const [tracked, setTracked] = useState(() => trackGroupPins(null, rows, grouping, syncKey, loading))
  // Adjusted while rendering, so the first frame after an edit already holds the row.
  const next = trackGroupPins(tracked, rows, grouping, syncKey, loading)
  if (next !== tracked) {
    setTracked(next)
  }

  const pendingMoves = useMemo(() => getPendingMoves(next), [next])
  return { pins: next.pins, pendingMoves }
}
