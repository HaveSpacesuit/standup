import type { ReactNode } from 'react'
import { Box, Button, CircularProgress, Typography } from '@mui/material'
import type { SxProps, Theme } from '@mui/material/styles'
import { Icon } from '@stratakit/mui'
import svgArrowRight from '@stratakit/icons/arrow-right.svg'
import svgCheckmark from '@stratakit/icons/checkmark.svg'
import type { InboxSourceId } from '../utils/inboxPreferences'
import { INBOX_SOURCE_META } from './inboxDisplay'

// The rows share these columns, through subgrid, so the labels, messages and links line up from one row to the next:
// the source's icon, its label, a mark of its state, what it says, and the link to its page.
const listSx: SxProps<Theme> = {
  listStyle: 'none',
  m: 0,
  px: 1.5,
  py: 0,
  boxSizing: 'border-box',
  display: 'grid',
  gridTemplateColumns: 'auto auto 1rem minmax(0, 1fr) auto',
  columnGap: 1,
  width: 'fit-content',
  maxWidth: '100%',
}

const rowSx: SxProps<Theme> = {
  display: 'grid',
  gridTemplateColumns: 'subgrid',
  gridColumn: '1 / -1',
  alignItems: 'center',
  minHeight: 36,
  color: 'text.secondary',
}

/** The sections with nothing to show, one slim row each, so the cards above them are the ones that need a look. */
export function InboxQuietList({ children }: { children: ReactNode }) {
  return <Box component="ul" aria-label="Sections with nothing to show" sx={listSx}>{children}</Box>
}

/** A section with nothing to show: its name, what it says, and the link to the page that owns its items. */
export function InboxQuietRow({ source, message, notSetUp, loading, headingLevel, onOpenPage }: {
  source: InboxSourceId
  message: string
  /** Nothing is chosen on the source's page yet, which is not the same as having checked and found nothing. */
  notSetUp: boolean
  /** It is reading again; what it says holds until the read ends. */
  loading: boolean
  headingLevel: 'h2' | 'h3'
  onOpenPage?: () => void
}) {
  const meta = INBOX_SOURCE_META[source]
  return (
    <Box component="li" data-inbox-source={source} data-inbox-quiet sx={rowSx}>
      <Icon href={meta.iconHref} />
      <Typography variant="body-md" render={headingLevel === 'h3' ? <h3 /> : <h2 />} sx={{ fontWeight: 600, m: 0, color: 'inherit' }}>{meta.label}</Typography>
      <Box component="span" sx={{ display: 'inline-flex', justifyContent: 'center' }}>
        {loading ? <CircularProgress size={14} aria-label={`Updating ${meta.label}`} /> : notSetUp ? null : <Icon href={svgCheckmark} />}
      </Box>
      <Typography variant="body-sm" component="span" sx={{ minWidth: 0 }}>{message}</Typography>
      <Button
        size="small"
        variant="text"
        href={meta.pageHref}
        onClick={onOpenPage}
        endIcon={<Icon href={svgArrowRight} />}
        aria-label={`Open ${meta.pageLabel}`}
        sx={{ justifySelf: 'start', whiteSpace: 'nowrap' }}
      >
        Open {meta.pageLabel}
      </Button>
    </Box>
  )
}
