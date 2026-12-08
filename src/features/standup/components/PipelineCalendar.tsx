import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Alert, Box, Button, IconButton, Skeleton, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgPrevious from '@stratakit/icons/chevron-left.svg'
import svgNext from '@stratakit/icons/chevron-right.svg'
import type { AdoRequestClient } from '../../../ado/httpClient'
import { POST_APPROVAL_LABELS, type PipelineWindow } from '../../../ado/pipelineRunsApi'
import type { WatchHistory } from '../hooks/usePipelineRuns'
import { formatDateKey, startOfLocalDay } from '../utils/dateOnly'
import { daysInCalendarMonth, describePipelineDay, groupPipelineDays, monthStart, type TileOutcome } from '../utils/pipelineCalendar'
import type { FailureCache } from '../utils/pipelineFailureEvidence'
import { formatRunDay, pluralizeTests } from '../utils/testHealth'
import { AppTooltip } from './AppTooltip'
import { visuallyHiddenSx } from './developmentCardDisplay'
import { PipelineDayDialog } from './PipelineDayDialog'
import { PipelineWatchLabel } from './PipelineWatchLabel'

const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const shortMonth = new Intl.DateTimeFormat(undefined, { month: 'short' })
const weekday = new Intl.DateTimeFormat(undefined, { weekday: 'short' })
const rangeLabel = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
const weekend = (date: number) => [0, 6].includes(new Date(date).getDay())
const passed = 'var(--stratakit-color-text-positive-base)'
const failed = 'var(--stratakit-color-text-critical-base)'
const DAY_TILE_SIZE = '2.25rem'

const skeletonSx = {
  mx: 'auto',
  '@media (forced-colors: active)': { forcedColorAdjust: 'none', bgcolor: 'GrayText', animation: 'none' },
} as const

const tileSx = {
  position: 'relative', display: 'inline-grid', placeItems: 'center', overflow: 'hidden', boxSizing: 'border-box',
  minWidth: DAY_TILE_SIZE, height: DAY_TILE_SIZE, px: .5, border: '1px solid currentColor', borderRadius: 1,
  font: 'inherit', fontWeight: 650, fontVariantNumeric: 'tabular-nums', lineHeight: 1,
  color: passed, bgcolor: 'color-mix(in srgb, var(--stratakit-color-bg-positive-base) 10%, var(--stratakit-color-bg-page-base))',
  '--corner': failed, '--chip-size': '.8rem',
  '&[data-failed]': { color: failed, '--corner': passed, borderWidth: '3px', bgcolor: 'color-mix(in srgb, var(--stratakit-color-bg-critical-base) 16%, var(--stratakit-color-bg-page-base))' },
  '&[data-corner]::after': { content: '""', position: 'absolute', right: 0, bottom: 0, height: 'var(--chip-size)',
    borderRight: 'var(--chip-size) solid var(--corner)', clipPath: 'polygon(100% 0,100% 100%,0 100%)' },
  '&[data-corner="warning"]::after': { borderColor: passed, clipPath: 'polygon(100% 0,100% 28%,28% 100%,0 100%)' },
  '&:is(button)': { cursor: 'pointer' },
  '&:is(button):hover': { outline: '1px solid currentColor', outlineOffset: 1 },
  '&:is(button):focus-visible': { outline: '2px solid var(--stratakit-color-border-accent-base)', outlineOffset: 2 },
  '@media (forced-colors: active)': {
    '&, &[data-failed]': { color: 'ButtonText', bgcolor: 'ButtonFace', borderColor: 'ButtonText' },
    '&[data-failed]': { borderStyle: 'double' }, '&[data-corner]::after': { borderColor: 'ButtonText' },
  },
} as const

const key: [TileOutcome, string][] = [
  [{ failed: false, corner: null }, 'Clean passes'], [{ failed: true, corner: null }, 'All failed'],
  [{ failed: false, corner: 'mixed' }, 'Passed last, earlier failure'], [{ failed: true, corner: 'mixed' }, 'Failed last, earlier pass'],
  [{ failed: false, corner: 'warning' }, 'Warnings, no failures'],
]

function MonthPicker({ month, range, onChange }: { month: number; range: PipelineWindow; onChange: (month: number) => void }) {
  const first = monthStart(range.start), last = monthStart(range.end - 1)
  if (monthStart(first, 3) > last) {
    const months = []
    for (let m = first; m <= last; m = monthStart(m, 1)) months.push(m)
    return <ToggleButtonGroup size="small" exclusive aria-label="History month" value={month}
      onChange={(_, next: number | null) => { if (next !== null) onChange(next) }}>
      {months.map((m) => <ToggleButton key={m} value={m} render={<Button size="small" />}>{shortMonth.format(m)}</ToggleButton>)}
    </ToggleButtonGroup>
  }
  const monthValue = (ms: number) => formatDateKey(new Date(ms)).slice(0, -3).padStart(7, '0')
  return <Stack direction="row" sx={{ alignItems: 'center', gap: .5 }}>
    <IconButton label="Previous month" disabled={month === first} onClick={() => onChange(monthStart(month, -1))}><Icon href={svgPrevious} /></IconButton>
    <TextField type="month" size="small" value={monthValue(month)} slotProps={{ htmlInput: { 'aria-label': 'History month', min: monthValue(first), max: monthValue(last) } }}
      onChange={(event) => {
        const [year, part] = event.target.value.split('-').map(Number)
        if (year > 0 && part >= 1 && part <= 12) {
          const next = new Date(month).setFullYear(year, part - 1, 1)
          onChange(Math.max(first, Math.min(next, last)))
        }
      }} />
    <IconButton label="Next month" disabled={month === last} onClick={() => onChange(monthStart(month, 1))}><Icon href={svgNext} /></IconButton>
  </Stack>
}

type Props = {
  histories: WatchHistory[]; range: PipelineWindow; historyDays: number; client: AdoRequestClient
  cache: FailureCache; isActive: boolean; onRetry: (id: string) => void; loading: boolean
}

function CalendarRow({ history, dates, client, cache, isActive, onRetry, loading }: Pick<Props, 'client' | 'cache' | 'isActive' | 'onRetry' | 'loading'> & {
  history: WatchHistory; dates: number[]
}) {
  const days = useMemo(() => groupPipelineDays(history.runs), [history.runs])
  const [selected, setSelected] = useState<number | null>(null)
  const name = history.watch.shortName || history.watch.name
  const renderDay = (date: number) => {
    if (history.pending) return <Skeleton variant="rounded" width={DAY_TILE_SIZE} height={DAY_TILE_SIZE} sx={skeletonSx} />
    const runs = days.get(date)
    if (!runs) return <><span aria-hidden="true">–</span><Box component="span" sx={visuallyHiddenSx}>No completed runs</Box></>
    const { summary, tile } = describePipelineDay(runs)
    const approval = runs.at(-1)?.release?.postApproval
    const label = `${name}, ${formatRunDay(new Date(date))}: ${summary}${approval ? ` · ${POST_APPROVAL_LABELS[approval]}` : ''}`
    return <AppTooltip title={label}>
      <Box component="button" type="button" aria-label={label} aria-haspopup="dialog" data-failed={tile.failed || undefined}
        data-corner={tile.corner ?? undefined} sx={tileSx} onClick={() => setSelected(date)}>{runs.length}</Box>
    </AppTooltip>
  }
  return <>
    <TableRow aria-busy={history.pending || undefined}>
      <TableCell component="th" scope="row"><PipelineWatchLabel watch={history.watch} /></TableCell>
      {history.error && !history.pending ? <TableCell colSpan={dates.length}>
        <Alert severity="warning" action={<Button size="small" disabled={loading} onClick={() => onRetry(history.watch.id)}>Retry</Button>}>
          History unavailable: {history.error}
        </Alert>
      </TableCell> : dates.map((date) => (
        <TableCell key={date} align="center" data-weekend={weekend(date) || undefined} aria-hidden={history.pending || undefined}>
          {renderDay(date)}
        </TableCell>
      ))}
    </TableRow>
    {isActive && selected !== null && days.has(selected) && !history.error && <PipelineDayDialog
      day={selected} history={history} days={days} client={client} cache={cache} onClose={() => setSelected(null)} />}
  </>
}

export function PipelineCalendar({ histories, range, historyDays, ...rowProps }: Props) {
  const [chosen, setChosen] = useState<number | null>(null)
  const current = monthStart(range.end - 1)
  const month = Math.min(current, Math.max(monthStart(range.start), chosen ?? current))
  const dates = useMemo(() => daysInCalendarMonth(month, range), [month, range])
  const scroll = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollLeft = month === current ? scroll.current.scrollWidth : 0
  }, [month, current])
  return <Stack spacing={1.5} sx={{ minWidth: 0 }}>
    <Stack direction="row" sx={{ alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
      <Typography variant="body-lg" render={<h2 />} sx={{ fontWeight: 700 }}>Run history</Typography>
      <Typography variant="body-sm" color="text.secondary">Last {pluralizeTests(historyDays, 'day')} · {rangeLabel.format(range.start)} – {rangeLabel.format(range.end - 1)}</Typography>
    </Stack>
    <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
      <MonthPicker month={month} range={range} onChange={(next) => setChosen(next === current ? null : next)} />
      <Typography variant="body-sm" color="text.secondary">Number = completed runs · Color = final result · Select a day for details</Typography>
    </Stack>
    <TableContainer ref={scroll} role="region" aria-label="Pipeline calendar history" tabIndex={0} sx={{ position: 'relative', maxHeight: '65vh', overflow: 'auto' }}>
      <Table stickyHeader size="small" sx={{
        '& th, & td': { px: 1, py: .75 }, '& td:not([colspan])': { minWidth: '3.2rem', color: 'text.secondary' },
        '& th[scope="row"], & thead th:first-of-type': { position: 'sticky', left: 0, zIndex: 1, bgcolor: 'var(--stratakit-color-bg-page-base)',
          minWidth: { xs: '8rem', sm: '12rem' }, maxWidth: { xs: '9rem', sm: '17rem' }, overflowWrap: 'anywhere' },
        '& thead th': { whiteSpace: 'nowrap', bgcolor: 'var(--stratakit-color-bg-page-depth)' }, '& thead th:first-of-type': { zIndex: 3 },
        '& [data-weekend]': { bgcolor: 'var(--stratakit-color-bg-page-depth)' },
        '& [aria-current="date"]': { boxShadow: 'inset 0 -2px var(--stratakit-color-border-accent-base)' },
      }}>
        <Box component="caption" sx={visuallyHiddenSx}>{monthLabel.format(month)}: completed runs by local finish date</Box>
        <TableHead><TableRow><TableCell scope="col">Pipeline / source</TableCell>{dates.map((date) => {
          const today = date === startOfLocalDay(range.end - 1)
          return <TableCell key={date} scope="col" align="center" aria-current={today ? 'date' : undefined} data-weekend={weekend(date) || undefined}>
            {today ? 'Today' : weekday.format(date)} {new Date(date).getDate()}
          </TableCell>
        })}</TableRow></TableHead>
        <TableBody>{histories.map((history) => <CalendarRow key={history.watch.id} history={history} dates={dates} {...rowProps} />)}</TableBody>
      </Table>
    </TableContainer>
    <Stack direction="row" sx={{ alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
      <Typography variant="body-sm" sx={{ fontWeight: 650 }}>Day key</Typography>
      {key.map(([tile, label]) => <Typography key={label} variant="body-sm" color="text.secondary" sx={{ display: 'inline-flex', gap: .5, alignItems: 'center' }}>
        <Box component="span" aria-hidden="true" data-failed={tile.failed || undefined} data-corner={tile.corner ?? undefined}
          sx={{ ...tileSx, minWidth: '1.5rem', height: '1.5rem', '--chip-size': '.5rem', px: 0 }}>3</Box>{label}
      </Typography>)}
      <Typography variant="body-sm" color="text.secondary">– No completed runs</Typography>
    </Stack>
  </Stack>
}
