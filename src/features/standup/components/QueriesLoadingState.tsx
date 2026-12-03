import { Box, CircularProgress, Skeleton, Typography } from '@mui/material'

const SKELETON_ROW_COUNT = 8
const SIGNAL_SKELETON_WIDTHS = [80, 120, 150, 170]

/** The Signals bar and rows, as placeholders like the Backlog's, so the page keeps its shape while the query runs. */
export function QueriesLoadingState({ queryName }: { queryName?: string }) {
  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', bgcolor: 'background.paper' }}>
      <Box
        aria-hidden="true"
        data-queries-signals-skeleton=""
        sx={{
          flex: '0 0 auto',
          display: 'flex',
          alignItems: 'center',
          gap: 0.75,
          px: 2,
          py: 0.75,
          borderBottom: '1px solid',
          borderColor: 'divider',
        }}
      >
        <Skeleton variant="text" width={72} sx={{ mr: 0.5 }} />
        {SIGNAL_SKELETON_WIDTHS.map((width, index) => (
          <Skeleton key={`signal-${index}`} variant="rounded" width={width} height={24} sx={{ borderRadius: 999 }} />
        ))}
      </Box>
      <Box
        role="status"
        sx={{
          px: 2,
          py: 1.25,
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          borderBottom: '1px solid',
          borderColor: 'divider',
        }}
      >
        <CircularProgress size={18} />
        <Box>
          <Typography variant="body-sm" sx={{ fontWeight: 700 }}>
            Loading query...
          </Typography>
          <Typography variant="body-sm" color="text.secondary">
            {queryName ? `Running “${queryName}” in Azure DevOps.` : 'Running the saved query in Azure DevOps.'}
          </Typography>
        </Box>
      </Box>
      <Box aria-hidden="true" sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 2, display: 'grid', gap: 1, alignContent: 'start' }}>
        {Array.from({ length: SKELETON_ROW_COUNT }).map((_, index) => (
          <Skeleton key={`queries-loading-row-${index}`} variant="rounded" height={28} />
        ))}
      </Box>
    </Box>
  )
}
