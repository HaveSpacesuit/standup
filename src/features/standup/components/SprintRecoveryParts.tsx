import { Badge, Box, Button, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgCheckmark from '@stratakit/icons/checkmark.svg'
import svgHourglass from '@stratakit/icons/hourglass.svg'
import type { ReactNode } from 'react'
import type { WorkItemSummary } from '../../../ado/types'
import { LOAD_LABEL_TEXT, type LoadLabel } from '../utils/sprintRecovery'
import { EffortBadge, WorkItemTypeIcon } from './WorkItemCardParts'

export type ChipTone = 'positive' | 'attention' | 'info' | 'neutral'

const BADGE_COLORS = { positive: 'success', attention: 'warning', info: 'info' } as const

/** A small outlined label, in the same style as the lane labels on the board. */
export function RecoveryChip({ tone = 'neutral', iconHref, children }: { tone?: ChipTone; iconHref?: string; children: ReactNode }) {
  return (
    <Badge
      variant="inline"
      type="outlined"
      size="small"
      color={tone === 'neutral' ? undefined : BADGE_COLORS[tone]}
      max={Infinity}
      badgeContent={(
        <>
          {iconHref ? <Icon href={iconHref} style={{ color: `var(--stratakit-color-icon-${tone}-base)` }} /> : null}
          {children}
        </>
      )}
    />
  )
}

/** The neutral label for how a person's queue compares with the team's, worded as on the board's lane heads. */
export function LoadChip({ label }: { label: LoadLabel }) {
  return (
    <RecoveryChip tone={label === 'full-plate' ? 'neutral' : 'positive'} iconHref={label === 'full-plate' ? svgHourglass : svgCheckmark}>
      {LOAD_LABEL_TEXT[label]}
    </RecoveryChip>
  )
}

export function ChipRow({ children }: { children: ReactNode }) {
  return <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5 }}>{children}</Box>
}

/** A work item's type icon, number and title, with its effort at the end. */
export function ItemLine({ card, trailing }: { card: WorkItemSummary; trailing?: ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.75, minWidth: 0 }}>
      <Typography component="span" variant="body-sm" sx={{ flex: 1, minWidth: 0, lineHeight: 1.4, overflowWrap: 'anywhere' }}>
        <WorkItemTypeIcon item={card} />
        <Box component="strong" sx={{ fontWeight: 600, color: 'text.secondary', mr: 0.5, fontVariantNumeric: 'tabular-nums' }}>{card.id}</Box>
        {' '}{card.title}
      </Typography>
      {typeof card.effort === 'number' && Number.isFinite(card.effort) ? <EffortBadge effort={card.effort} /> : null}
      {trailing}
    </Box>
  )
}

export function LinkButton({ children, ...props }: Parameters<typeof Button>[0]) {
  return <Button size="small" variant="text" {...props}>{children}</Button>
}
