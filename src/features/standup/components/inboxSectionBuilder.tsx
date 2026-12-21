import type { ReactNode } from 'react'
import { filterInboxEntries, type InboxEntry } from '../utils/inboxEntries'
import type { InboxHidden, InboxSourceId } from '../utils/inboxPreferences'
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
  /** The section itself; a section the group counts as clear shows a read in progress as an update, not a first read. */
  render: (clear: boolean) => ReactNode
}

type SectionOptions<Value> = {
  loading: boolean
  error: string | null
  notSetUp?: string
  allClear?: string
  onRefresh?: () => void
  /** A source may keep its entries while re-reading. */
  refreshing?: boolean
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
    return {
      id,
      count: visible.length,
      hiddenCount: hiddenKeys.length,
      loading: options.loading,
      error: options.error,
      notSetUp: Boolean(options.notSetUp),
      render: (clear) => (
        <InboxSection
          key={id}
          source={id}
          entries={visible}
          limit={limit}
          loading={options.loading && !clear}
          updating={options.refreshing || (options.loading && clear)}
          error={options.error}
          notSetUp={options.notSetUp}
          allClear={options.allClear}
          onRefresh={options.onRefresh}
          filtering={filter.trim() !== ''}
          hiddenCount={hiddenKeys.length}
          onRestoreHidden={() => onRestoreHidden(hiddenKeys)}
          note={options.note}
          headingLevel={headingLevel}
          onOpenPage={onOpenPage}
          renderEntry={options.renderEntry}
        />
      ),
    }
  }
}
