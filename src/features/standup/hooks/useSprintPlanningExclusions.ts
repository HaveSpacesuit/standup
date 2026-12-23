import { useState } from 'react'
import type { PlanningSprint } from '../utils/sprintPlanning'

function readExclusions(key: string | null) {
  const empty = new Set<string>()
  if (!key) return { key, ids: empty, warning: null }
  try {
    const stored = window.localStorage.getItem(key)
    const ids: unknown = stored === null ? [] : JSON.parse(stored)
    if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) {
      return { key, ids: new Set<string>(ids), warning: null }
    }
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof DOMException)) throw error
  }
  return { key, ids: empty, warning: 'Could not read the developer selection on this device. All developers are included.' }
}

/** A local planning choice, never a change to Azure DevOps membership or availability. */
export function useSprintPlanningExclusions(teamId: string, sprint: PlanningSprint | null) {
  const key = sprint ? `standup:sprint-planning-exclusions:${teamId}:${sprint.id ?? sprint.path.toLowerCase()}` : null
  const [saved, setSaved] = useState(() => readExclusions(key))
  const current = saved.key === key ? saved : readExclusions(key)
  if (saved !== current) setSaved(current)

  function save(ids: ReadonlySet<string>) {
    if (!key) return 'Select a sprint before changing developers.'
    try {
      if (ids.size) window.localStorage.setItem(key, JSON.stringify([...ids]))
      else window.localStorage.removeItem(key)
    } catch (error) {
      if (!(error instanceof DOMException)) throw error
      return 'Could not save the developer selection. Check that this browser allows local storage.'
    }
    setSaved({ key, ids: new Set(ids), warning: null })
    return null
  }

  return { ids: current.ids, warning: current.warning, save }
}
