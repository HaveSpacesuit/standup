import type { ReactNode } from 'react'
import { filterInboxEntries, type InboxEntry } from '../utils/inboxEntries'
import type { InboxHidden, InboxSourceId } from '../utils/inboxPreferences'
import { describeInboxEmpty } from './inboxDisplay'
import { InboxQuietRow } from './InboxQuietRows'
import { InboxSection } from './InboxSection'

/** One section as its group sees it: what it shows, for the group's own summary, and the section itself. */
export type InboxSectionModel = {
  id: InboxSourceId
  /** Items listed, after the quick filter and anything put away. */
  count: number
  hiddenCount: number
  loading: boolean
  error: string | null
  /** The source has nothing chosen yet on its own page, so it has nothing to say either way. */
  notSetUp: boolean
  node: ReactNode
  /** The section as the slim row it takes while it has nothing to show. */
  quietNode: ReactNode
}

type SectionOptions<Value> = {
  loading: boolean
  error: string | null
  notSetUp?: string
  allClear?: string
  onRetry?: () => void
  note?: ReactNode
  renderEntry: (entry: InboxEntry<Value>) => ReactNode
}

export type InboxSectionContext = {
  hidden: InboxHidden
  filter: string
  /** The clock the snoozes are checked against. */
  now: number
  limit: number
  headingLevel: 'h2' | 'h3'
  onRestoreHidden: (keys: readonly string[]) => void
  onOpenPage?: () => void
}

/** Returns a function that turns a source's entries into a section and the numbers its group summarizes. */
export function createInboxSectionBuilder({ hidden, filter, now, limit, headingLevel, onRestoreHidden, onOpenPage }: InboxSectionContext) {
  return <Value,>(id: InboxSourceId, entries: readonly InboxEntry<Value>[], options: SectionOptions<Value>): InboxSectionModel => {
    const { visible, hiddenKeys } = filterInboxEntries(entries, { hidden, filter, now })
    const filtering = filter.trim() !== ''
    return {
      id,
      count: visible.length,
      hiddenCount: hiddenKeys.length,
      loading: options.loading,
      error: options.error,
      notSetUp: Boolean(options.notSetUp),
      node: (
        <InboxSection
          key={id}
          source={id}
          entries={visible}
          limit={limit}
          loading={options.loading}
          error={options.error}
          notSetUp={options.notSetUp}
          allClear={options.allClear}
          onRetry={options.onRetry}
          filtering={filtering}
          hiddenCount={hiddenKeys.length}
          onRestoreHidden={() => onRestoreHidden(hiddenKeys)}
          note={options.note}
          headingLevel={headingLevel}
          onOpenPage={onOpenPage}
          renderEntry={options.renderEntry}
        />
      ),
      quietNode: (
        <InboxQuietRow
          key={id}
          source={id}
          message={describeInboxEmpty(id, { notSetUp: options.notSetUp, filtering, allClear: options.allClear })}
          notSetUp={Boolean(options.notSetUp)}
          loading={options.loading}
          headingLevel={headingLevel}
          onOpenPage={onOpenPage}
        />
      ),
    }
  }
}
