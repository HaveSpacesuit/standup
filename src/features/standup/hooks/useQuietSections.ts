import { useState } from 'react'
import { trackQuietSections, type InboxSectionStatus } from '../utils/inboxQuietSections'
import type { InboxSourceId } from '../utils/inboxPreferences'

const NO_QUIET_SECTIONS: ReadonlySet<InboxSourceId> = new Set()

/** The sections of a group that have nothing to show; see trackQuietSections for how a refresh leaves them alone. */
export function useQuietSections(sections: readonly InboxSectionStatus[]): ReadonlySet<InboxSourceId> {
  const [tracked, setTracked] = useState(NO_QUIET_SECTIONS)
  // Adjusted while rendering, so a section that has something to say is already a card in the frame it changes.
  const next = trackQuietSections(tracked, sections)
  if (next !== tracked) {
    setTracked(next)
  }
  return next
}
