import { Box, Typography } from '@mui/material'
import type { Theme } from '@mui/material/styles'
import type { ReadySprintForecast } from '../utils/sprintForecast'
import {
  describeForecastBars,
  describeForecastScope,
  describeForecastStatus,
  FORECAST_SEGMENTS,
  getProjectedPercent,
  type ForecastBarView,
  type ForecastSegmentKey,
} from '../utils/sprintForecastView'

const formatEffort = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 })
const tabular = { fontVariantNumeric: 'tabular-nums' } as const

// CSS-variable palette, so colors follow the active color scheme.
const paletteOf = (theme: Theme) => (theme.vars || theme).palette

function segmentColor(theme: Theme, key: ForecastSegmentKey): string {
  const palette = paletteOf(theme)
  switch (key) {
    case 'complete':
      return palette.success.main
    case 'inProgress':
      return palette.info.main
    case 'notStarted':
      return `color-mix(in srgb, ${palette.text.secondary} 55%, ${palette.background.paper})`
  }
}

function ForecastBar({ bar }: { bar: ForecastBarView }) {
  return (
    <>
      <Typography component="span" variant="body-sm" color="text.secondary">{bar.label}</Typography>
      <Box
        role="img"
        aria-label={bar.description}
        sx={(theme) => ({
          display: 'flex',
          height: 10,
          borderRadius: 5,
          overflow: 'hidden',
          bgcolor: paletteOf(theme).action.hover,
        })}
      >
        {bar.segments.map(({ key, width }) => (
          <Box key={key} sx={(theme) => ({ width: `${width * 100}%`, bgcolor: segmentColor(theme, key) })} />
        ))}
      </Box>
      <Typography component="span" variant="body-sm" sx={{ ...tabular, fontWeight: 600, textAlign: 'right' }}>
        {formatEffort.format(bar.total)} pts
      </Typography>
    </>
  )
}

export function SprintForecastDetails({ forecast }: { forecast: ReadySprintForecast }) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1 }}>
        <Typography variant="headline-sm" render={<span />} sx={{ ...tabular, fontWeight: 700 }}>
          {getProjectedPercent(forecast)}%
        </Typography>
        <Typography component="span" variant="body-sm" color="text.secondary">
          of scope projected to finish · {describeForecastStatus(forecast)}
        </Typography>
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto', alignItems: 'center', columnGap: 1, rowGap: 1 }}>
        {describeForecastBars(forecast).map((bar) => <ForecastBar key={bar.key} bar={bar} />)}
      </Box>
      <Box component="ul" aria-label="Effort now" sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1.5, m: 0, p: 0, listStyle: 'none' }}>
        {FORECAST_SEGMENTS.map(({ key, label }) => (
          <Typography key={key} component="li" variant="caption-md" color="text.secondary" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
            <Box
              component="span"
              aria-hidden
              sx={(theme) => ({ width: 8, height: 8, borderRadius: '50%', bgcolor: segmentColor(theme, key) })}
            />
            {label} <Box component="span" sx={tabular}>{formatEffort.format(forecast.current[key])}</Box>
          </Typography>
        ))}
      </Box>
      <Typography variant="caption-md" color="text.secondary">
        {describeForecastScope(forecast)}
      </Typography>
    </Box>
  )
}