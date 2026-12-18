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

/**
 * The sections with nothing waiting, loading, failing or put away, which a group folds into one line each so the sections
 * that need attention stand out. A section stays quiet while it reads again, because most sources report loading on every
 * read and a refresh would otherwise open each quiet section into a card and close it again. A section not yet seen
 * clear stays a card, with its placeholder, until its first read ends. Returns `previous` itself when nothing changed,
 * so it can be kept in state.
 */
export function trackQuietSections(previous: ReadonlySet<InboxSourceId>, sections: readonly InboxSectionStatus[]): ReadonlySet<InboxSourceId> {
  const quiet = new Set<InboxSourceId>()
  for (const section of sections) {
    const empty = !section.error && section.count === 0 && section.hiddenCount === 0
    if (empty && (!section.loading || previous.has(section.id))) quiet.add(section.id)
  }
  return quiet.size === previous.size && [...quiet].every((id) => previous.has(id)) ? previous : quiet
}
