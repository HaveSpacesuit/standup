import { Box, Typography } from '@mui/material'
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

/** The sprint's pace beside the effort that is the viewer's: how much is finished, in review, with QA, and still open. */
export function AssignmentsSprintRibbon({ iteration, sprintName, segments }: {
  iteration: IterationInfo | null
  sprintName: string | null
  segments: SprintEffortSegments
}) {
  const { palette } = useTheme()
  const name = iteration?.name ?? sprintName
  if (!name) {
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
      aria-label="Your sprint"
      sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 3, rowGap: 1, px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}
    >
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
    </Box>
  )
}
