import { useId, useState, type HTMLAttributes, type ReactNode } from 'react'
import { Alert, Box, Button, CircularProgress, Divider, IconButton, ListItemIcon, ListItemText, Menu, MenuItem, Paper, Skeleton, Typography } from '@mui/material'
import type { SxProps, Theme } from '@mui/material/styles'
import { Icon } from '@stratakit/mui'
import svgArrowRight from '@stratakit/icons/arrow-right.svg'
import svgCheckmark from '@stratakit/icons/checkmark.svg'
import svgClock from '@stratakit/icons/clock.svg'
import svgDismiss from '@stratakit/icons/dismiss.svg'
import svgMoreHorizontal from '@stratakit/icons/more-horizontal.svg'
import type { InboxEntry } from '../utils/inboxEntries'
import type { InboxSourceId } from '../utils/inboxPreferences'
import { describeInboxEmpty, INBOX_SOURCE_META } from './inboxDisplay'
import { METER_TRACK_COLOR } from './workItemTableDisplay'
import { TERTIARY_TEXT_COLOR } from './developmentCardDisplay'

/** What the row's menu can do with an item; a snooze ends tomorrow or in a week. */
export type InboxHideAction = 'dismiss' | 'snooze-day' | 'snooze-week'

const rowSx: SxProps<Theme> = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 1,
  px: 1.5,
  py: 1,
  borderTop: 1,
  borderColor: 'divider',
  '&:first-of-type': { borderTop: 0 },
  '& > .inbox-row-body': { flex: 1, minWidth: 0, display: 'grid', gap: 0.75 },
  '& > .inbox-row-tools': { flex: 'none', display: 'inline-flex', alignItems: 'center', my: -0.5 },
}

/** One item in a section: its content, then the buttons to put it away. */
export function InboxRow({ itemLabel, onHide, menuItems, rowProps, children, ...rest }: {
  /** Names the item for the buttons, such as "PR 481". */
  itemLabel: string
  onHide: (action: InboxHideAction) => void
  /** Extra menu entries, such as MenuItems that open or copy the item, placed above Snooze. */
  menuItems?: (close: () => void) => ReactNode
  /** Attributes for the row itself, such as the keyboard and context-menu handlers that edit a work item. */
  rowProps?: HTMLAttributes<HTMLElement> & { 'data-busy'?: string }
  children: ReactNode
} & { 'data-inbox-key'?: string }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const menuId = useId()
  const close = () => setAnchor(null)
  const hide = (action: InboxHideAction) => {
    close()
    onHide(action)
  }

  return (
    <Box component="li" sx={rowSx} {...rowProps} {...rest}>
      <Box className="inbox-row-body">{children}</Box>
      <Box className="inbox-row-tools">
        <IconButton size="small" label={`Dismiss ${itemLabel}`} onClick={() => onHide('dismiss')}>
          <Icon href={svgDismiss} />
        </IconButton>
        <IconButton
          size="small"
          label={`More actions for ${itemLabel}`}
          aria-haspopup="menu"
          aria-expanded={anchor !== null || undefined}
          aria-controls={anchor ? menuId : undefined}
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          <Icon href={svgMoreHorizontal} />
        </IconButton>
        <Menu id={menuId} anchorEl={anchor} open={anchor !== null} onClose={close} slotProps={{ list: { 'aria-label': `Actions for ${itemLabel}`, dense: true } }}>
          {menuItems?.(close)}
          {menuItems ? <Divider component="li" /> : null}
          <MenuItem onClick={() => hide('snooze-day')}>
            <ListItemIcon><Icon href={svgClock} /></ListItemIcon>
            <ListItemText>Snooze until tomorrow</ListItemText>
          </MenuItem>
          <MenuItem onClick={() => hide('snooze-week')}>
            <ListItemIcon><Icon href={svgClock} /></ListItemIcon>
            <ListItemText>Snooze for a week</ListItemText>
          </MenuItem>
          <MenuItem onClick={() => hide('dismiss')}>
            <ListItemIcon><Icon href={svgDismiss} /></ListItemIcon>
            <ListItemText>Dismiss</ListItemText>
          </MenuItem>
        </Menu>
      </Box>
    </Box>
  )
}

const countSx: SxProps<Theme> = {
  minWidth: 20,
  height: 18,
  px: 0.75,
  borderRadius: 999,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  bgcolor: METER_TRACK_COLOR,
  fontSize: 11,
  fontWeight: 700,
  fontVariantNumeric: 'tabular-nums',
}

// A section with items to look at says so in the accent color; one with none stays neutral.
const activeCountSx: SxProps<Theme> = {
  ...countSx,
  bgcolor: 'var(--stratakit-color-bg-accent-muted)',
  color: 'var(--stratakit-color-text-accent-strong)',
}

type InboxSectionProps<Value> = {
  source: InboxSourceId
  /** The items left after the quick filter and anything put away. */
  entries: readonly InboxEntry<Value>[]
  /** How many items a section lists before "Show all". */
  limit: number
  /** Nothing has been read yet. */
  loading?: boolean
  error?: string | null
  onRetry?: () => void
  /** Says so, in place of the all-clear line, when the source's page has nothing chosen yet, such as no pinned queries. */
  notSetUp?: string
  /** Replaces the all-clear line when something else is worth saying about an empty list, such as what the queue still holds. */
  allClear?: string
  /** The quick filter is narrowing the section. */
  filtering?: boolean
  /** Items put away that the section would otherwise list. */
  hiddenCount: number
  onRestoreHidden: () => void
  /** A line under the list, such as a note that the section is partial. */
  note?: ReactNode
  renderEntry: (entry: InboxEntry<Value>) => ReactNode
  /** Under a team's heading, the section's own heading is one level lower. */
  headingLevel?: 'h2' | 'h3'
  /** Runs as the page link opens, such as to select the team the section belongs to. */
  onOpenPage?: () => void
}

function SectionBody<Value>({ source, entries, limit, loading, error, onRetry, notSetUp, allClear, filtering, renderEntry }: InboxSectionProps<Value>) {
  const [expanded, setExpanded] = useState(false)
  const meta = INBOX_SOURCE_META[source]
  if (error && entries.length === 0) {
    return (
      <Alert role="alert" severity="warning" action={onRetry ? <Button size="small" onClick={onRetry}>Retry</Button> : undefined} sx={{ m: 1 }}>
        {error}
      </Alert>
    )
  }
  if (loading && entries.length === 0) {
    return (
      <Box role="status" aria-busy="true" aria-label={`Loading ${meta.label}`} sx={{ p: 1.5, display: 'grid', gap: 1 }}>
        <Skeleton variant="text" width="62%" />
        <Skeleton variant="text" width="44%" />
      </Box>
    )
  }
  if (entries.length === 0) {
    return (
      <Typography variant="body-sm" role="status" sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 1.25, color: 'text.secondary' }}>
        <Icon href={svgCheckmark} />
        {describeInboxEmpty(source, { notSetUp, filtering, allClear })}
      </Typography>
    )
  }

  const shown = expanded ? entries : entries.slice(0, limit)
  return (
    <>
      {error ? <Alert role="alert" severity="warning" sx={{ m: 1 }}>{error}</Alert> : null}
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {shown.map((entry) => renderEntry(entry))}
      </Box>
      {entries.length > limit ? (
        <Box sx={{ px: 1, pb: 0.5 }}>
          <Button size="small" variant="text" aria-expanded={expanded} onClick={() => setExpanded((current) => !current)}>
            {expanded ? 'Show fewer' : `Show all ${entries.length}`}
          </Button>
        </Box>
      ) : null}
    </>
  )
}

/** One source's items under a heading with its count and a link to the page that owns them. */
export function InboxSection<Value>(props: InboxSectionProps<Value>) {
  const { source, entries, loading, error, hiddenCount, onRestoreHidden, note, headingLevel = 'h2', onOpenPage } = props
  const meta = INBOX_SOURCE_META[source]
  const headingId = useId()
  const counting = !(loading && entries.length === 0) && !(error && entries.length === 0)

  return (
    <Paper component="section" variant="outlined" aria-labelledby={headingId} data-inbox-source={source} sx={{ minWidth: 0, overflow: 'hidden', display: 'flex', flexDirection: 'column' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.5, minHeight: 40, bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider' }}>
        <Icon href={meta.iconHref} />
        <Typography id={headingId} variant="body-md" render={headingLevel === 'h3' ? <h3 /> : <h2 />} sx={{ fontWeight: 700, m: 0 }}>{meta.label}</Typography>
        {counting ? <Box component="span" sx={entries.length > 0 ? activeCountSx : countSx} aria-label={`${entries.length} ${entries.length === 1 ? 'item' : 'items'}`}>{entries.length}</Box> : null}
        {loading && entries.length > 0 ? <CircularProgress size={14} aria-label={`Updating ${meta.label}`} /> : null}
        <Button
          size="small"
          variant="text"
          href={meta.pageHref}
          onClick={onOpenPage}
          endIcon={<Icon href={svgArrowRight} />}
          aria-label={`Open ${meta.pageLabel}`}
          sx={{ ml: 'auto', whiteSpace: 'nowrap' }}
        >
          Open {meta.pageLabel}
        </Button>
      </Box>
      <SectionBody {...props} />
      {hiddenCount > 0 || note ? (
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1, mt: 'auto', px: 1.5, py: 0.5, borderTop: 1, borderColor: 'divider', color: TERTIARY_TEXT_COLOR }}>
          {note ? <Typography variant="body-sm" component="span">{note}</Typography> : null}
          {hiddenCount > 0 ? (
            <Button size="small" variant="text" onClick={onRestoreHidden} sx={{ ml: 'auto' }}>
              Bring back {hiddenCount} put away
            </Button>
          ) : null}
        </Box>
      ) : null}
    </Paper>
  )
}
