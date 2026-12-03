import { Box, Paper, Skeleton, Typography } from '@mui/material'

export function PullRequestsLoadingState({ viewLabel }: { viewLabel: string }) {
  return (
    <>
      <Typography role="status" variant="body-sm" sx={{ px: 2, py: 1.25, borderBottom: 1, borderColor: 'divider' }}>
        Loading pull requests...
      </Typography>
      <Box component="section" aria-label={viewLabel} aria-busy="true" sx={{ flex: 1, minHeight: 0, overflowY: 'auto', p: 2, containerType: 'inline-size' }}>
        <Box aria-hidden="true">
          <Paper variant="outlined" sx={{
            p: 4, mb: 4, display: 'grid', gap: 4,
            '@container (min-width: 48rem)': { gridTemplateColumns: '0.7fr 1fr 1.65fr' },
          }}>
            {[64, 104, 132].map((width) => (
              <Box key={width}>
                <Skeleton variant="text" width={width} height={16} />
                <Skeleton variant="text" width="70%" height={32} />
                <Skeleton variant="text" width="50%" />
              </Box>
            ))}
          </Paper>
          <Paper variant="outlined" sx={{ overflow: 'hidden' }}>
            <Skeleton variant="rectangular" height={36} />
            {Array.from({ length: 8 }, (_, index) => (
              <Box key={index} sx={{
                minWidth: 1028, height: 52, px: 4, display: 'grid', alignItems: 'center', gap: 4,
                gridTemplateColumns: 'minmax(0, 1fr) max(9rem, 12%) max(8rem, 10%) max(10rem, 13%) max(15rem, 22%)',
                borderTop: 1, borderColor: 'divider',
              }}>
                <Box>
                  <Skeleton variant="text" width={index % 2 ? '82%' : '65%'} />
                  <Skeleton variant="text" width="44%" height={14} />
                </Box>
                <Skeleton variant="text" width="75%" />
                <Skeleton variant="text" width="50%" />
                <Skeleton variant="rounded" width="55%" height={8} />
                <Skeleton variant="text" width="70%" />
              </Box>
            ))}
          </Paper>
        </Box>
      </Box>
    </>
  )
}
