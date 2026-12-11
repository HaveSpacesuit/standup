import { Box, Button, Typography } from '@mui/material'
import { useTheme } from '@mui/material/styles'
import type { IterationInfo } from '../../../ado/types'
import { formatSprintDateRange, getSprintProgress } from '../utils/sprintDates'
import { formatEffort } from '../utils/sprintEffortTotals'
import type { SprintEffortSegments } from '../utils/myAssignments'
import { getStatusColumnColor } from '../utils/statusColumnStyles'
import { TERTIARY_TEXT_COLOR } from './developmentCardDisplay'
import { METER_TRACK_COLOR } from './workItemTableDisplay'

function describeProgress(iteration: IterationInfo | null): string | null {
  if (!iteration) {
    return null
  }

  const progress = getSprintProgress(iteration.startDate, iteration.finishDate)
  switch (progress.status) {
    case 'active':
      return `Day ${progress.day} of ${progress.totalDays} · ${progress.daysLeft} ${progress.daysLeft === 1 ? 'day' : 'days'} left`
    case 'upcoming':
      return 'Not started'
    case 'ended':
      return 'Ended'
    case 'unavailable':
      return null
  }
}

/** What changed since the viewer last looked, and the two ways to act on it. */
export type AssignmentChangesSummary = {
  count: number
  /** The moment counted from, as a phrase after "since", such as "yesterday 5:12 PM". */
  since: string
  changedOnly: boolean
  onToggleChangedOnly: () => void
  onMarkAllSeen: () => void
}

const CHANGES_ACCENT = 'var(--stratakit-color-border-accent-strong)'

function AssignmentChanges({ count, since, changedOnly, onToggleChangedOnly, onMarkAllSeen }: AssignmentChangesSummary) {
  return (
    <Box sx={{ ml: 'auto', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
      <Typography
        role="status"
        component="span"
        variant="body-sm"
        sx={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 0.75,
          px: 1.25,
          py: 0.25,
          borderRadius: 999,
          bgcolor: count > 0 ? 'var(--stratakit-color-bg-accent-muted)' : undefined,
          color: count > 0 ? 'text.primary' : TERTIARY_TEXT_COLOR,
        }}
      >
        {count > 0 ? <Box component="span" aria-hidden="true" sx={{ width: 7, height: 7, borderRadius: '50%', flex: 'none', bgcolor: CHANGES_ACCENT }} /> : null}
        {count > 0 ? (
          <>
            <Box component="span" sx={{ fontWeight: 700 }}>{count} {count === 1 ? 'change' : 'changes'}</Box>
            {' '}since {since}
          </>
        ) : `No changes since ${since}`}
      </Typography>
      {count > 0 ? (
        <>
          <Button size="small" variant={changedOnly ? 'contained' : 'text'} aria-pressed={changedOnly} onClick={onToggleChangedOnly}>
            Show only changed
          </Button>
          <Button size="small" variant="text" onClick={onMarkAllSeen}>Mark all seen</Button>
        </>
      ) : null}
    </Box>
  )
}

/** The sprint's pace beside the effort that is the viewer's: how much is finished, in review, with QA, and still open. */
export function AssignmentsSprintRibbon({ iteration, sprintName, segments, changes }: {
  iteration: IterationInfo | null
  sprintName: string | null
  segments: SprintEffortSegments
  /** What changed since the viewer last looked; the ribbon shows it even when no sprint is named. */
  changes?: AssignmentChangesSummary
}) {
  const { palette } = useTheme()
  const name = iteration?.name ?? sprintName
  if (!name && !changes) {
    return null
  }

  const progress = describeProgress(iteration)
  const dates = iteration ? formatSprintDateRange(iteration.startDate, iteration.finishDate, { short: true }) : ''
  const parts = [
    { key: 'done', label: 'done', value: segments.done, color: getStatusColumnColor('Done', palette) },
    { key: 'review', label: 'in review', value: segments.review, color: getStatusColumnColor('Review', palette) },
    ...(segments.withQa > 0 ? [{ key: 'withQa', label: 'with QA', value: segments.withQa, color: 'var(--stratakit-color-bg-info-base)' }] : []),
    { key: 'open', label: 'open', value: segments.open, color: getStatusColumnColor('Active', palette) },
  ]

  return (
    <Box
      component="section"
      aria-label={changes ? 'Your sprint and what changed' : 'Your sprint'}
      sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 3, rowGap: 1, px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}
    >
      {name ? (
        <>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="body-sm" sx={{ fontWeight: 700 }}>{name}</Typography>
            {progress || dates ? (
              <Typography variant="caption-md" sx={{ color: TERTIARY_TEXT_COLOR }}>
                {[progress, dates].filter(Boolean).join(' · ')}
              </Typography>
            ) : null}
          </Box>

          <Box sx={{ flex: '1 1 240px', maxWidth: 480, minWidth: 0 }}>
            {segments.total > 0 ? (
              <>
                <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, flexWrap: 'wrap', mb: 0.5 }}>
                  <Typography variant="caption-md" sx={{ fontWeight: 700 }}>
                    Your effort {formatEffort(segments.total)} pts
                  </Typography>
                  <Typography variant="caption-md" sx={{ color: TERTIARY_TEXT_COLOR }}>
                    {parts.map((part) => `${formatEffort(part.value)} ${part.label}`).join(' · ')}
                  </Typography>
                </Box>
                <Box aria-hidden="true" sx={{ display: 'flex', gap: '2px', height: 8, borderRadius: 999, overflow: 'hidden', bgcolor: METER_TRACK_COLOR }}>
                  {parts.filter((part) => part.value > 0).map((part) => (
                    <Box key={part.key} sx={{ flex: `${part.value} 1 0`, bgcolor: part.color }} />
                  ))}
                </Box>
              </>
            ) : (
              <Typography variant="caption-md" sx={{ color: TERTIARY_TEXT_COLOR }}>
                None of your items in this sprint have an effort estimate.
              </Typography>
            )}
          </Box>
        </>
      ) : null}

      {changes ? <AssignmentChanges {...changes} /> : null}
    </Box>
  )
}
