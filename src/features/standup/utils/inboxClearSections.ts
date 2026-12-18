import type { InboxSourceId } from './inboxPreferences'

/** What a group knows about one of its sections, which is enough to tell whether the section has anything to say. */
export type InboxSectionStatus = {
  id: InboxSourceId
  /** Items listed, after the quick filter and anything put away. */
  count: number
  hiddenCount: number
  loading: boolean
  error: string | null
}

export type InboxFoldStatus = Pick<InboxSectionStatus, 'id' | 'error'> & { notSetUp: boolean }

/**
 * The sections with nothing waiting, failing or put away. A section stays clear while it reads again, until the read
 * brings something: most sources report loading on every read, and a refresh would otherwise show each clear section as
 * a first read, with placeholders, and open a team that has nothing to do. A section not yet seen clear is not clear
 * until its first read ends. Returns `previous` itself when nothing changed, so it can be kept in state.
 */
export function trackClearSections(previous: ReadonlySet<InboxSourceId>, sections: readonly InboxSectionStatus[]): ReadonlySet<InboxSourceId> {
  const clear = new Set<InboxSourceId>()
  for (const section of sections) {
    const empty = !section.error && section.count === 0 && section.hiddenCount === 0
    if (empty && (!section.loading || previous.has(section.id))) clear.add(section.id)
  }
  return clear.size === previous.size && [...clear].every((id) => previous.has(id)) ? previous : clear
}

export function canFoldInboxSections(sections: readonly InboxFoldStatus[], clear: ReadonlySet<InboxSourceId>): boolean {
  return sections.every((section) => !section.error && (clear.has(section.id) || section.notSetUp))
}
