import { useState } from 'react'
import { Box, Button, ButtonBase, Dialog, DialogContent, DialogTitle, Divider, IconButton, Skeleton, Typography } from '@mui/material'
import { useTheme } from '@mui/material/styles'
import { Icon } from '@stratakit/mui'
import svgCalendar from '@stratakit/icons/calendar.svg'
import svgDismiss from '@stratakit/icons/dismiss.svg'
import svgReschedule from '@stratakit/icons/reschedule.svg'
import svgWindowExpand from '@stratakit/icons/window-expand.svg'
import type { IterationInfo, IterationWindowInfo } from '../../../ado/types'
import type { EffortFlowPoint } from '../hooks/useEffortFlowHistory'
import { parseDateOnly } from '../utils/dateOnly'
import { formatSprintDate, formatSprintDateRange, getSprintProgress, type SprintProgress } from '../utils/sprintDates'
import type { SprintEffortTotals, SprintForecast } from '../utils/sprintForecast'
import { formatEffort, formatEffortPoints } from '../utils/sprintEffortTotals'
import { getStatusColumnColor, STATUS_COLUMNS } from '../utils/statusColumnStyles'
import { AppTooltip } from './AppTooltip'
import { visuallyHiddenSx } from './developmentCardDisplay'
import { EffortFlowChart } from './EffortFlowChart'
import { SprintForecastChip, type RecoveryIdeasLink } from './SprintForecastChip'

type SprintRibbonProps = {
  onOpenCalendar?: () => void
  iterationWindow: IterationWindowInfo
  isLoading?: boolean
  error?: string | null
  /** Effort per status for the visible current-sprint items. */
  effortTotals: SprintEffortTotals
  effortFlowPoints: EffortFlowPoint[]
  effortFlowLoading: boolean
  sprintForecast: SprintForecast
  colorScheme: 'light' | 'dark'
  /** A reminder to close out a sprint that is ending or just ended; it takes the flow chart's place. */
  closeoutNudge?: SprintCloseoutNudgeProps | null
  /** An entry to the recovery panel, shown in the forecast popover while the sprint is At risk. */
  recoveryIdeas?: RecoveryIdeasLink | null
}

export type SprintCloseoutNudgeProps = {
  /** "Sprint 42 ends tomorrow" */
  message: string
  unfinished: number
  sprintName: string
  onOpen: () => void
  onHide: () => void
}

const TRACK_COLOR = 'var(--stratakit-color-bg-glow-on-surface-neutral-pressed)'

// Lower-priority groups drop out as the ribbon narrows, so it always stays on one line.
const hideBelow = (width: number) => ({ [`@container (max-width: ${width}px)`]: { display: 'none' } })

const ribbonSx = {
  containerType: 'inline-size',
  height: 44,
  flexShrink: 0,
  px: 2,
  display: 'flex',
  alignItems: 'center',
  gap: 2,
  borderBottom: '1px solid',
  borderColor: 'divider',
  bgcolor: 'background.paper',
  whiteSpace: 'nowrap',
  overflow: 'hidden',
} as const

const groupSx = { display: 'flex', alignItems: 'center', gap: 1, flexShrink: 0 } as const

function RibbonDivider({ hideBelowWidth }: { hideBelowWidth?: number }) {
  return (
    <Divider
      orientation="vertical"
      flexItem
      sx={{ my: 1.5, ...(hideBelowWidth ? hideBelow(hideBelowWidth) : {}) }}
    />
  )
}

function SprintIdentity({
  current,
  onOpenCalendar,
}: {
  current: IterationInfo | null
  onOpenCalendar?: () => void
}) {
  const shortRange = formatSprintDateRange(current?.startDate, current?.finishDate, { short: true })
  const fullRange = formatSprintDateRange(current?.startDate, current?.finishDate)
  const accessibleName = current ? `Open team calendar for ${current.fullName}` : 'Open team calendar'

  return (
    <AppTooltip
      title={current ? `${accessibleName} · ${fullRange}` : accessibleName}
    >
      <ButtonBase
        nativeButton
        aria-label={accessibleName}
        aria-haspopup="dialog"
        disabled={!onOpenCalendar}
        onClick={onOpenCalendar}
        sx={{
          ...groupSx,
          flexShrink: 1,
          minWidth: 0,
          px: 1,
          py: 0.5,
          ml: -1,
          borderRadius: 1,
          '&:hover': { bgcolor: 'action.hover' },
          '&:active': { bgcolor: 'action.selected' },
          '&.Mui-focusVisible': { outline: '2px solid currentColor', outlineOffset: 1 },
        }}
      >
        <Icon href={svgCalendar} style={{ color: 'var(--stratakit-color-icon-neutral-secondary)', flexShrink: 0 }} />
        <Typography
          component="span"
          variant="body-sm"
          sx={{ fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0 }}
        >
          {current?.name ?? 'Current sprint'}
        </Typography>
        <Typography component="span" variant="body-sm" color="text.secondary">
          {shortRange}
        </Typography>
      </ButtonBase>
    </AppTooltip>
  )
}

function SprintProgressSummary({ progress }: { progress: SprintProgress }) {
  if (progress.status === 'active') {
    const { day, totalDays, daysLeft } = progress
    return (
      <Box sx={groupSx}>
        <Typography component="span" variant="body-sm" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          Day {day} of {totalDays}
        </Typography>
        <Box
          aria-hidden="true"
          sx={{ width: 96, height: 6, borderRadius: 999, bgcolor: TRACK_COLOR, overflow: 'hidden', ...hideBelow(640) }}
        >
          <Box
            sx={{
              width: `${Math.round((day / totalDays) * 100)}%`,
              height: '100%',
              borderRadius: 999,
              bgcolor: 'var(--stratakit-color-bg-mono-base)',
            }}
          />
        </Box>
        <Typography component="span" variant="body-sm" color="text.secondary">
          {daysLeft === 1 ? '1 day left' : `${daysLeft} days left`}
        </Typography>
      </Box>
    )
  }

  const label = progress.status === 'upcoming'
    ? `Starts ${formatSprintDate(progress.startsOn)}`
    : progress.status === 'ended'
      ? 'Sprint ended'
      : 'Days: unavailable'

  return (
    <Typography component="span" variant="body-sm" color="text.secondary" sx={{ flexShrink: 0 }}>
      {label}
    </Typography>
  )
}

function SprintEffortSummary({ totals }: { totals: SprintEffortTotals }) {
  const theme = useTheme()
  const total = STATUS_COLUMNS.reduce((sum, status) => sum + totals[status], 0)
  const breakdown = STATUS_COLUMNS.map((status) => `${status} ${formatEffort(totals[status])}`).join(', ')

  return (
    <Box sx={groupSx}>
      <Typography component="span" variant="body-sm" sx={{ fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>
        <Box component="span" sx={visuallyHiddenSx}>Current sprint effort: </Box>
        {formatEffortPoints(total)}
      </Typography>
      <AppTooltip
        title={
          <Box component="span" sx={{ display: 'grid', gridTemplateColumns: 'auto auto auto', columnGap: 1, alignItems: 'center' }}>
            {STATUS_COLUMNS.map((status) => (
              <Box key={status} component="span" sx={{ display: 'contents' }}>
                <Box component="span" sx={{ width: 8, height: 8, borderRadius: 0.5, bgcolor: getStatusColumnColor(status, theme.palette) }} />
                <span>{status}</span>
                <Box component="span" sx={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                  {formatEffort(totals[status])}
                </Box>
              </Box>
            ))}
          </Box>
        }
      >
        <Box
          role="img"
          tabIndex={0}
          aria-label={`Current sprint effort by status: ${breakdown}`}
          sx={{
            display: 'flex',
            width: 120,
            height: 8,
            borderRadius: 999,
            overflow: 'hidden',
            bgcolor: TRACK_COLOR,
            ...hideBelow(820),
          }}
        >
          {total > 0
            ? STATUS_COLUMNS.map((status) => totals[status] > 0 ? (
                <Box key={status} sx={{ flex: `${totals[status]} 0 0px`, bgcolor: getStatusColumnColor(status, theme.palette) }} />
              ) : null)
            : null}
        </Box>
      </AppTooltip>
    </Box>
  )
}

function NextSprint({ next, pushRight }: { next: IterationInfo; pushRight: boolean }) {
  const start = parseDateOnly(next.startDate)
  const startsOn = start && !Number.isNaN(start.getTime()) ? ` · starts ${formatSprintDate(start)}` : ''

  return (
    <AppTooltip title={`${next.fullName} · ${formatSprintDateRange(next.startDate, next.finishDate)}`}>
      <Typography
        component="span"
        variant="body-sm"
        color="text.secondary"
        tabIndex={0}
        sx={{ ml: pushRight ? 'auto' : 0, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', ...hideBelow(1150) }}
      >
        Next: {next.name}{startsOn}
      </Typography>
    </AppTooltip>
  )
}

function CloseoutNudge({ message, unfinished, sprintName, onOpen, onHide }: SprintCloseoutNudgeProps) {
  return (
    <Box
      role="status"
      sx={{
        ...groupSx,
        ml: 'auto',
        gap: 1,
        minWidth: 0,
        flexShrink: 1,
        height: 30,
        pl: 1.5,
        pr: 0.5,
        borderRadius: 999,
        border: '1px solid var(--stratakit-color-border-accent-muted)',
        bgcolor: 'var(--stratakit-color-bg-accent-muted)',
      }}
    >
      <Icon href={svgReschedule} style={{ color: 'var(--stratakit-color-icon-accent-strong)', flexShrink: 0 }} />
      <Typography component="span" variant="body-sm" sx={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', ...hideBelow(720) }}>
        <b>{message}</b> · {unfinished} unfinished
      </Typography>
      <Button size="small" variant="contained" color="primary" onClick={onOpen} aria-haspopup="dialog" sx={{ flexShrink: 0, height: 24 }}>
        Close out {sprintName}…
      </Button>
      <IconButton size="small" label={`Hide for ${sprintName}`} onClick={onHide}>
        <Icon href={svgDismiss} />
      </IconButton>
    </Box>
  )
}

/** One-line sprint context above the Development board: dates, progress, effort, forecast, and flow. */
export function SprintRibbon({
  onOpenCalendar,
  iterationWindow,
  isLoading = false,
  error,
  effortTotals,
  effortFlowPoints,
  effortFlowLoading,
  sprintForecast,
  colorScheme,
  closeoutNudge = null,
  recoveryIdeas = null,
}: SprintRibbonProps) {
  const [isChartDialogOpen, setIsChartDialogOpen] = useState(false)

  if (isLoading) {
    return (
      <Box component="section" aria-label="Current sprint" aria-busy="true" sx={ribbonSx}>
        <Typography component="span" variant="body-sm" color="text.secondary">
          Loading sprint info...
        </Typography>
        <Skeleton variant="text" width={220} />
        <Skeleton variant="rounded" width={150} height={24} />
      </Box>
    )
  }

  if (error) {
    return (
      <Box component="section" aria-label="Current sprint" sx={ribbonSx}>
        <Typography role="status" component="span" variant="body-sm" color="error">
          Sprint summary unavailable — team iteration metadata could not be loaded.
        </Typography>
      </Box>
    )
  }

  const { current, next } = iterationWindow
  const progress = getSprintProgress(current?.startDate, current?.finishDate)

  return (
    <Box component="section" aria-label="Current sprint" sx={ribbonSx}>
      <SprintIdentity current={current} onOpenCalendar={onOpenCalendar} />
      <RibbonDivider />
      <SprintProgressSummary progress={progress} />
      <RibbonDivider />
      <SprintEffortSummary totals={effortTotals} />
      <Box sx={{ flexShrink: 0, display: 'flex' }}>
        <SprintForecastChip forecast={sprintForecast} recoveryIdeas={recoveryIdeas} sprintName={current?.name} progress={progress} />
      </Box>
      {closeoutNudge ? null : (
        <>
          <RibbonDivider hideBelowWidth={980} />
          <Box sx={{ ...groupSx, gap: 0.5, ...hideBelow(980) }}>
            <Box sx={{ width: effortFlowPoints.length > 0 ? 120 : 'auto', height: 28 }}>
              <EffortFlowChart points={effortFlowPoints} isLoading={effortFlowLoading} colorScheme={colorScheme} />
            </Box>
            <IconButton size="small" label="Effort flow" onClick={() => setIsChartDialogOpen(true)}>
              <Icon href={svgWindowExpand} />
            </IconButton>
          </Box>
        </>
      )}
      {closeoutNudge ? <CloseoutNudge {...closeoutNudge} /> : null}
      {next ? <NextSprint next={next} pushRight={!closeoutNudge} /> : null}

      <Dialog open={isChartDialogOpen} onClose={() => setIsChartDialogOpen(false)} fullWidth maxWidth="lg">
        <DialogTitle>Effort flow — current sprint</DialogTitle>
        <DialogContent sx={{ height: 480, pb: 3 }}>
          <EffortFlowChart
            points={effortFlowPoints}
            isLoading={effortFlowLoading}
            colorScheme={colorScheme}
            variant="detailed"
          />
        </DialogContent>
      </Dialog>
    </Box>
  )
}
