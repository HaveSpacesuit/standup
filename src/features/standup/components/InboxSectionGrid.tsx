import { Box } from '@mui/material'
import type { SxProps, Theme } from '@mui/material/styles'
import type { InboxLayout, InboxSourceId } from '../utils/inboxPreferences'
import type { InboxSectionModel } from './inboxSectionBuilder'
import { InboxQuietList } from './InboxQuietRows'

const cardsSx: SxProps<Theme> = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 440px), 1fr))', gap: 2 }
const stackedSx: SxProps<Theme> = { display: 'grid', gap: 2 }

/**
 * Lays the sections that have something to show out as cards, one under another or sharing a row's height, in the
 * order they were turned on. The quiet ones follow as a short list of rows.
 */
export function InboxSectionGrid({ layout, sections, quiet }: {
  layout: InboxLayout
  sections: readonly InboxSectionModel[]
  quiet: ReadonlySet<InboxSourceId>
}) {
  const cards = sections.filter((model) => !quiet.has(model.id))
  const rows = sections.filter((model) => quiet.has(model.id))
  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      {cards.length > 0 ? <Box sx={layout === 'cards' ? cardsSx : stackedSx}>{cards.map((model) => model.node)}</Box> : null}
      {rows.length > 0 ? <InboxQuietList>{rows.map((model) => model.quietNode)}</InboxQuietList> : null}
    </Box>
  )
}
