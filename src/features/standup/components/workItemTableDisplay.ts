import type { SxProps, Theme } from '@mui/material/styles'

/** The empty part of a meter, such as the unlit Impact bars. */
export const METER_TRACK_COLOR = 'var(--stratakit-color-bg-glow-on-surface-neutral-pressed)'

// The column header cell shared by the work item tables. The scroller sits at a fractional offset (the app's 0.8px
// hairlines), and Chromium can snap a stuck header 1-2px below the scroller's clip edge, exposing the row scrolled
// behind it. Sticking 1px above the edge keeps the header flush with the clip. Larger offsets are worse: the clip's own
// rounding then decides where the header is visible.
export const stickyHeadCellSx: SxProps<Theme> = { bgcolor: 'background.paper', whiteSpace: 'nowrap', top: '-1px', zIndex: 3 }

// The id sits before the title like on the cards. Tables spread this into the cell holding WorkItemTitle: plain class
// names styled from the cell keep each row to one sx.
export const workItemTitleCellSx = {
  overflowWrap: 'anywhere' as const,
  '& .work-item-id': {
    mr: 0.5,
    fontWeight: 650,
    fontVariantNumeric: 'tabular-nums',
    color: 'text.secondary',
  },
}

// The first line of a Work item cell whose row has tools: the title, then Reload and Edit (WorkItemActions) and the
// preview's eye button at the cell's end, level with the title's first line. The title shrinks first, so a compact
// title still ends in an ellipsis before the buttons.
export const workItemTitleRowSx: SxProps<Theme> = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 1,
  '& > *': { minWidth: 0 },
  '& > .preview-toggle, & > .work-item-actions': { flex: 'none', ml: 'auto', my: -0.5 },
  '& > .work-item-actions + .preview-toggle': { ml: 0 },
}

// Tables spread this into the table's sx. While a Needs attention or Signals chip is on, rows marked
// data-emphasis="dim" fade so the matches stand out in place, and come back while hovered or focused.
export const dimmedRowsSx = {
  '& tr[data-emphasis="dim"] > th, & tr[data-emphasis="dim"] > td': {
    opacity: 0.35,
    filter: 'grayscale(0.6)',
    transition: 'opacity 120ms ease, filter 120ms ease',
  },
  '& tr[data-emphasis="dim"]:hover > th, & tr[data-emphasis="dim"]:hover > td, & tr[data-emphasis="dim"]:focus-within > th, & tr[data-emphasis="dim"]:focus-within > td': {
    opacity: 1,
    filter: 'none',
  },
}
