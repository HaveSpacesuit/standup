import { memo, useMemo } from 'react'
import { Box, Button, Paper, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgFlag from '@stratakit/icons/flag.svg'
import type { TeamPullRequest } from '../../../ado/teamPullRequestInboxApi'
import { countSharedFailingChecks, summarizePullRequestQueue } from '../utils/teamPullRequestViews'
import { formatDayCount } from '../utils/sprintDates'

type PullRequestQueueSnapshotProps = {
  items: readonly TeamPullRequest[]
  validationHighlighted: boolean
  onToggleValidation: () => void
}

const headingSx = { color: 'text.secondary', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', mb: 1.5 } as const
const AGE_BUCKETS = [
  { key: 'under3', label: 'under 3d', color: 'var(--stratakit-color-bg-mono-muted)' },
  { key: 'from3To6', label: 'at 3-6d', color: 'var(--stratakit-color-bg-mono-base)' },
  { key: 'from7', label: 'at 7d+', color: 'var(--stratakit-color-bg-attention-base)' },
] as const

export const PullRequestQueueSnapshot = memo(function PullRequestQueueSnapshot({
  items,
  validationHighlighted,
  onToggleValidation,
}: PullRequestQueueSnapshotProps) {
  const summary = useMemo(() => summarizePullRequestQueue(items), [items])
  const sharedFailures = useMemo(() => countSharedFailingChecks(items), [items])
  const leadingFailure = sharedFailures[0]
  const authorLabel = summary.authorCount
    ? `${summary.authorCount}${summary.unknownAuthors ? ' known' : ''} ${summary.authorCount === 1 ? 'author' : 'authors'}`
    : items.length ? 'Authors unavailable' : '0 authors'

  return (
    <Paper
      component="article"
      aria-label="Queue snapshot"
      variant="outlined"
      style={{
        border: '1px solid var(--stratakit-color-border-neutral-muted)',
        borderBlockStart: '3px solid var(--stratakit-color-border-accent-base)',
        backgroundColor: 'var(--stratakit-color-bg-page-base)',
      }}
      sx={{
        mb: 4,
        flexShrink: 0,
        containerType: 'inline-size',
        containerName: 'pr-queue-snapshot',
        borderRadius: 'var(--stratakit-radius-md)',
      }}
    >
      <Box sx={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr)',
        gap: 4,
        p: 4,
        fontVariantNumeric: 'tabular-nums',
        '& > section': { minInlineSize: 0, overflowWrap: 'anywhere' },
        '& > section + section': { borderBlockStart: '1px solid', borderColor: 'divider', paddingBlockStart: 4 },
        '@container pr-queue-snapshot (min-width: 48rem)': {
          gridTemplateColumns: 'minmax(0, 0.7fr) minmax(0, 1fr) minmax(0, 1.65fr)',
          '& > section + section': {
            borderBlockStart: 0,
            paddingBlockStart: 0,
            borderInlineStart: '1px solid',
            borderColor: 'divider',
            paddingInlineStart: 4,
          },
        },
      }}>
        <Box component="section">
          <Typography variant="caption-sm" render={<h2 />} sx={headingSx}>Queue snapshot</Typography>
          <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 2, mb: 1 }}>
            <Typography variant="display-sm" render={<span />} sx={{ lineHeight: 1.15, fontWeight: 650, letterSpacing: '-0.04em' }}>{items.length}</Typography>
            <Typography variant="body-md">open {items.length === 1 ? 'PR' : 'PRs'}</Typography>
          </Box>
          <Typography variant="body-sm" color="text.secondary">
            {authorLabel} &middot; {summary.repositoryCount} {summary.repositoryCount === 1 ? 'repository' : 'repositories'}
          </Typography>
        </Box>

        <Box component="section">
          <Typography variant="caption-sm" render={<h2 />} sx={headingSx}>Time open</Typography>
          {items.length ? (
            <>
              <Box aria-hidden="true" sx={{ display: 'flex', gap: 0.75, blockSize: 6, my: 2 }}>
                {AGE_BUCKETS.map(({ key, color }) => summary.ages[key] ? (
                  <Box key={key} style={{ flex: `${summary.ages[key]} 1 0%` }} sx={{ bgcolor: color, borderRadius: 'var(--stratakit-radius-sm)' }} />
                ) : null)}
                {summary.ages.unknown ? (
                  <Box style={{ flex: `${summary.ages.unknown} 1 0%` }} sx={{ border: '1px dashed', borderColor: 'divider', borderRadius: 'var(--stratakit-radius-sm)' }} />
                ) : null}
              </Box>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 3, rowGap: 1, mb: 1 }}>
                {AGE_BUCKETS.map(({ key, label }) => (
                  <Typography key={key} variant="body-sm" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                    <Box component="b" sx={{ color: 'text.primary' }}>{summary.ages[key]}</Box> {label}
                  </Typography>
                ))}
                {summary.ages.unknown ? <Typography variant="body-sm" color="text.secondary">{summary.ages.unknown} age unknown</Typography> : null}
              </Box>
              <Typography variant="body-sm" color="text.secondary">
                {summary.oldestDays === undefined ? 'Age data unavailable' : `Oldest: ${formatDayCount(summary.oldestDays)}`}
              </Typography>
            </>
          ) : <Typography variant="body-sm" color="text.secondary">No open PRs in this view</Typography>}
        </Box>

        <Box component="section">
          <Typography variant="caption-sm" render={<h2 />} sx={headingSx}>Shared check watch</Typography>
          <Typography variant="body-md" sx={{ fontWeight: leadingFailure ? 650 : 400 }} color={leadingFailure ? 'text.primary' : 'text.secondary'}>
            {leadingFailure
              ? `${leadingFailure.name} failing on ${leadingFailure.pullRequestCount} PRs`
              : summary.unavailableChecks ? 'Not all checks could be assessed' : items.length ? 'No repeated check failures' : 'No checks to compare'}
          </Typography>
          {sharedFailures.length > 1 ? (
            <Typography variant="body-sm" color="text.secondary" sx={{ mt: 0.5 }}>
              +{sharedFailures.length - 1} other shared check {sharedFailures.length === 2 ? 'failure' : 'failures'}
            </Typography>
          ) : null}
          {summary.unavailableChecks ? (
            <Typography variant="body-sm" color="text.secondary" sx={{ mt: 0.5 }}>
              Checks unavailable on {summary.unavailableChecks} {summary.unavailableChecks === 1 ? 'PR' : 'PRs'}
            </Typography>
          ) : null}
          {leadingFailure ? (
            <Button
              size="small"
              variant="text"
              onClick={onToggleValidation}
              aria-pressed={validationHighlighted}
              startIcon={<Icon href={svgFlag} />}
              sx={{ mt: 0.5, marginInlineStart: -0.75, color: 'var(--stratakit-color-text-accent-strong)' }}
            >
              {validationHighlighted ? 'Clear validation highlight' : 'Highlight validation issues'}
            </Button>
          ) : null}
        </Box>
      </Box>
    </Paper>
  )
})
