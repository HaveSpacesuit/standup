import { useState } from 'react'
import { trackClearSections, type InboxSectionStatus } from '../utils/inboxClearSections'
import type { InboxSourceId } from '../utils/inboxPreferences'

const NO_CLEAR_SECTIONS: ReadonlySet<InboxSourceId> = new Set()

/** The sections of a group with nothing to show; see trackClearSections for how a refresh leaves them alone. */
export function useClearSections(sections: readonly InboxSectionStatus[]): ReadonlySet<InboxSourceId> {
  const [tracked, setTracked] = useState(NO_CLEAR_SECTIONS)
  // Adjusted while rendering, so a section that finds something is no longer clear in the frame it changes.
  const next = trackClearSections(tracked, sections)
  if (next !== tracked) {
    setTracked(next)
  }
  return next
}
