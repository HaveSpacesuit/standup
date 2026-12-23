import { useEffect, useState } from 'react'
import { Box, CircularProgress, LinearProgress, Skeleton, Typography } from '@mui/material'
import { visuallyHiddenSx } from './developmentCardDisplay'

/** Keep the progress announcement outside the placeholders, including while History begins showing real rows. */
export function SprintPlanningLoadingState({ view, message, progress, showSkeleton }: {
  view: 'plan' | 'history'
  message: string | null
  progress: number | null
  showSkeleton: boolean
}) {
  const [announcement, setAnnouncement] = useState('')
  useEffect(() => setAnnouncement(message ?? ''), [message])

  return (
    <>
      <Box role="status" sx={message ? { display: 'grid', gap: 1, maxWidth: 520 } : visuallyHiddenSx}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          {message ? <CircularProgress size={16} aria-hidden="true" /> : null}
          <Typography variant="body-sm">{announcement}</Typography>
        </Box>
        {message && progress !== null ? <LinearProgress variant="determinate" value={progress} aria-hidden="true" /> : null}
      </Box>
      {showSkeleton ? (
        <Box
          aria-busy="true"
          aria-hidden="true"
          inert
          sx={{
            display: 'grid', gap: 2,
            '& .MuiSkeleton-root': {
              '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
              '@media (forced-colors: active)': { forcedColorAdjust: 'none', bgcolor: 'GrayText', animation: 'none' },
            },
          }}
        >
          <Skeleton variant="rounded" width="min(100%, 24rem)" height={32} />
          {view === 'plan' ? (
            <Box sx={{ display: 'grid', gap: 1.5, p: 2, border: 1, borderColor: 'divider', borderRadius: 1 }}>
              <Skeleton variant="rounded" height={24} width="38%" />
              <Skeleton width="60%" />
              <Skeleton variant="rounded" height={18} />
              <Skeleton width="80%" />
            </Box>
          ) : null}
          <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: view === 'plan' ? { xs: '1fr', lg: '2fr 1fr' } : '1fr' }}>
            <Box sx={{ display: 'grid', gap: 1.5 }}>
              <Skeleton width="40%" />
              {Array.from({ length: 5 }, (_, index) => (
                <Box key={index} sx={{ display: 'grid', gridTemplateColumns: '1fr 3fr', alignItems: 'center', gap: 2 }}>
                  <Skeleton height={32} />
                  <Skeleton variant="rounded" height={view === 'plan' ? 10 : 24} />
                </Box>
              ))}
            </Box>
            {view === 'plan' ? <Skeleton variant="rounded" height={220} /> : null}
          </Box>
        </Box>
      ) : null}
    </>
  )
}
