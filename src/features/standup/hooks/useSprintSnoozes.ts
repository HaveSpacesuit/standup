import { useCallback, useMemo, useRef, useState } from 'react'
import {
  bringBackIdea,
  coolIdea,
  getRestingIdeas,
  getSnoozeWorkingDays,
  isSnoozed,
  loadSprintSnoozes,
  saveSprintSnoozes,
  snoozeIdea,
  type SnoozeMap,
  type SnoozeRecord,
} from '../utils/sprintRecoverySnooze'

export type SprintSnoozes = {
  /** Whether the idea is resting today, so the plan's ideas leave it out. */
  isHidden: (key: string) => boolean
  /** The ideas resting today, soonest to return first. */
  resting: Array<{ key: string; record: SnoozeRecord }>
  /** Rests the idea for a few working days; a repeat snooze lasts longer. */
  snooze: (key: string) => void
  /** Rests the idea after something was done about it, such as a review request, with a note saying what. */
  cool: (key: string, note: string) => void
  bringBack: (key: string) => void
  /** How many working days the idea's next snooze lasts. */
  snoozeDays: (key: string) => number
}

/**
 * A sprint's snoozed ideas, remembered in this browser per team and sprint. A snooze pauses an idea for a few working
 * days; it never dismisses one for the sprint.
 */
export function useSprintSnoozes(teamId: string, sprintName: string | undefined, sprintFinish: string | undefined): SprintSnoozes {
  const scope = `${teamId}\n${sprintName ?? ''}`
  const loaded = useMemo(() => (sprintName ? loadSprintSnoozes(teamId, sprintName) : {}), [teamId, sprintName])
  const [changed, setChanged] = useState<{ scope: string; snoozes: SnoozeMap } | null>(null)
  const snoozes = changed?.scope === scope ? changed.snoozes : loaded
  // Two changes in one event see each other's result, which state alone wouldn't give them.
  const latest = useRef({ scope, snoozes })
  latest.current = { scope, snoozes }

  const update = useCallback((change: (current: SnoozeMap, today: Date) => SnoozeMap) => {
    if (!sprintName) return
    const next = change(latest.current.snoozes, new Date())
    latest.current = { scope: latest.current.scope, snoozes: next }
    setChanged({ scope: latest.current.scope, snoozes: next })
    saveSprintSnoozes(teamId, sprintName, next)
  }, [teamId, sprintName])

  return useMemo<SprintSnoozes>(() => ({
    isHidden: (key) => isSnoozed(snoozes, key, new Date()),
    resting: getRestingIdeas(snoozes, new Date()),
    snooze: (key) => update((current, today) => snoozeIdea(current, key, today, sprintFinish)),
    cool: (key, note) => update((current, today) => coolIdea(current, key, today, note, sprintFinish)),
    bringBack: (key) => update((current, today) => bringBackIdea(current, key, today)),
    snoozeDays: (key) => getSnoozeWorkingDays(snoozes, key),
  }), [snoozes, sprintFinish, update])
}
