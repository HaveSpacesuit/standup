import { useCallback, useEffect, useState } from 'react'
import {
  markAssignmentsSeen,
  parseAssignmentVisit,
  serializeAssignmentVisit,
  startAssignmentVisit,
  type AssignmentVisit,
} from '../utils/assignmentChanges'
import { loadAssignmentsVisit, saveAssignmentsVisit } from '../utils/lastViews'

type HeldVisit = {
  teamId: string
  visit: AssignmentVisit
}

function startVisit(teamId: string): AssignmentVisit {
  return startAssignmentVisit(parseAssignmentVisit(loadAssignmentsVisit(teamId)), Date.now())
}

/**
 * Where "changes since you last looked" is counted from for a team. It holds still across reloads and trips to other
 * pages, moves up after hours away (also for a tab left open overnight), and moves to now on `markAllSeen`.
 */
export function useAssignmentVisit(teamId: string) {
  const [held, setHeld] = useState<HeldVisit>(() => ({ teamId, visit: startVisit(teamId) }))
  let current = held
  if (held.teamId !== teamId) {
    // Adjusted while rendering, so a team's page never shows another team's baseline.
    current = { teamId, visit: startVisit(teamId) }
    setHeld(current)
  }
  const { visit } = current

  useEffect(() => {
    saveAssignmentsVisit(teamId, serializeAssignmentVisit(visit))
  }, [teamId, visit])

  useEffect(() => {
    const touch = () => {
      const stored = parseAssignmentVisit(loadAssignmentsVisit(teamId))
      if (stored) {
        saveAssignmentsVisit(teamId, serializeAssignmentVisit({ ...stored, lastActiveAt: new Date().toISOString() }))
      }
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        touch()
        return
      }

      const next = startVisit(teamId)
      saveAssignmentsVisit(teamId, serializeAssignmentVisit(next))
      setHeld((previous) => (previous.teamId === teamId && previous.visit.baselineAt !== next.baselineAt ? { teamId, visit: next } : previous))
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      touch()
    }
  }, [teamId])

  const markAllSeen = useCallback(() => setHeld({ teamId, visit: markAssignmentsSeen(Date.now()) }), [teamId])

  return { baselineAt: visit.baselineAt, markAllSeen }
}
