import type { ReactNode, Ref } from 'react'
import {
  Alert,
  Box,
  Button,
  ButtonBase,
  CircularProgress,
  FormControl,
  Link,
  MenuItem,
  Select,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material'
import type { SxProps, Theme } from '@mui/material/styles'
import { Icon } from '@stratakit/mui'
import svgCalendar from '@stratakit/icons/calendar.svg'
import svgCloudSync from '@stratakit/icons/cloud-sync.svg'
import type { ScheduledWork } from '../hooks/useSprintPlanningData'
import { formatRetrospectiveDay as formatDay } from '../utils/retrospectiveDisplay'
import {
  WORKLOAD_LABELS,
  getCommitmentShare,
  getSprintPattern,
  getWorkloadFill,
  getWorkloadStatus,
  getWorkloadTotal,
  type BaselineSummary,
  type PlanRow,
  type PlanningSprint,
  type SprintPlan,
  type WorkloadStatus,
} from '../utils/sprintPlanning'
import { readStringSelectValue } from '../utils/selectValues'
import { AdoAvatar } from './AdoAvatar'
import { AppTooltip } from './AppTooltip'
import { visuallyHiddenSx } from './developmentCardDisplay'
import { METER_TRACK_COLOR } from './workItemTableDisplay'
import {
  PLANNING_COLORS,
  describeCommitmentGap,
  describeHeadStart,
  formatPointCount,
  formatPoints,
  formatShare,
  plural,
  roundPoints,
  type WorkSelection,
} from './sprintPlanningDisplay'

type Props = {
  plan: SprintPlan
  summary: BaselineSummary
  target: PlanningSprint
  planningSprints: readonly PlanningSprint[]
  onTargetChange: (path: string) => void
  scheduled: ScheduledWork
  scheduledPending: boolean
  onRefreshScheduled: () => void
  teamDaysOff: number | null
  onAdjustAvailability: (() => void) | null
  onChooseDevelopers: (() => void) | null
  onShowWork: (selection: WorkSelection) => void
  headStartReturnRef: Ref<HTMLButtonElement>
  onExplain: () => void
  onFill: (() => void) | null
  onExploreSprint: (path: string) => void
}

const cardSx: SxProps<Theme> = { border: 1, borderColor: 'divider', borderRadius: 1, p: 2, display: 'grid', gap: 1.5, alignContent: 'start' }
const swatchSx = (background: string): SxProps<Theme> => ({ display: 'inline-block', width: 10, height: 10, borderRadius: 0.25, background, flex: '0 0 auto' })
const legendItemSx: SxProps<Theme> = { display: 'inline-flex', alignItems: 'center', gap: 0.75, whiteSpace: 'nowrap' }
const meterLineSx = {
  position: 'absolute', insetBlock: 0, ml: '-1px', borderLeft: '2px solid currentColor',
  bgcolor: 'var(--stratakit-color-bg-page-base)', boxShadow: '0 0 0 1px var(--stratakit-color-bg-page-base)',
}

const STATUS_TEXT_COLOR: Partial<Record<WorkloadStatus, string>> = {
  above: 'var(--stratakit-color-text-attention-base)',
  out: 'text.secondary',
  unknown: 'text.secondary',
  none: 'text.secondary',
}

function describeRefresh(scheduled: ScheduledWork, load: number): string {
  const time = new Date(scheduled.syncedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (scheduled.previousLoad === null) return `Checked ${time}`
  const delta = load - scheduled.previousLoad
  if (!delta) return `Checked again ${time} · scheduled effort unchanged`
  return `Checked again ${time} · ${delta > 0 ? '+' : '−'}${formatPoints(Math.abs(delta))} points since last check`
}

function describeCarryOverRoom({ capacity, remaining, reserve, headStart }: SprintPlan) {
  const room = roundPoints(capacity - remaining)
  if (room < 0) return `${headStart?.credit ? 'Estimated remaining work' : 'Scheduled work alone'} exceeds expected delivery by ${plural(-room, 'point')}.`
  if (room === 0) return `${headStart?.credit ? 'Estimated remaining work' : 'Scheduled work'} already matches expected delivery.`
  return `${reserve > room ? 'Only' : 'Up to'} ${plural(room, 'point')} can roll over before exceeding expected delivery.`
}

function MeterTick({ percent, side, children }: { percent: number; side: 'above' | 'below'; children: ReactNode }) {
  const above = side === 'above'
  return (
    <Box sx={{
      containerType: 'inline-size', display: 'flex', flexDirection: above ? 'column' : 'column-reverse', alignItems: 'flex-start', gap: 0.5,
      '&::after': {
        content: '""', width: 12, marginInlineStart: `calc(${percent}% - 6px)`,
        borderTop: '7px solid currentColor',
        clipPath: above ? 'polygon(0 0, 100% 0, 50% 100%)' : 'polygon(0 100%, 100% 100%, 50% 0)',
      },
    }}>
      <Box sx={{
        typography: 'body-sm', textAlign: 'center', maxInlineSize: '100%',
        // cqi measures the meter, % the label. Only the label shifts inward at the ends.
        translate: `clamp(0px, ${percent}cqi - 50%, 100cqi - 100%)`,
      }}>
        {children}
      </Box>
    </Box>
  )
}

function CommitmentMeter({ plan, onExplain }: Pick<Props, 'plan' | 'onExplain'>) {
  const { load, headStart, remaining, reserve, goal, capacity, flexible, gap } = plan
  const scale = Math.max(remaining + reserve, capacity, goal, 1)
  const percent = (value: number) => Math.min(100, value / scale * 100)
  const at = (value: number) => `${percent(value)}%`
  const showDeliveryLine = capacity > goal && remaining + reserve > capacity
  const projection = plan.carryOver?.status === 'ready'
    ? ` With ${formatPointCount(reserve)} of projected carry-over: ${describeCommitmentGap(gap)}.` : ''
  const label = `${formatPointCount(load)} scheduled; `
    + (headStart?.credit ? `estimated head start ${formatPointCount(headStart.credit)}; ${formatPointCount(remaining)} remaining; ` : '')
    + `recommended commitment ${formatPointCount(goal)}; `
    + `planned buffer ${formatPointCount(flexible)}; expected delivery ${formatPointCount(capacity)}.${projection}`
  return (
    <Box sx={{ minWidth: 0, color: 'text.primary' }}>
      <MeterTick percent={percent(goal)} side="above">
        <span aria-hidden="true">Recommended commitment <b>{goal}</b></span>
      </MeterTick>
      <Box role="img" aria-label={label} aria-describedby="sprint-plan-summary" sx={{
        position: 'relative', height: 18, borderRadius: 0.5, bgcolor: METER_TRACK_COLOR, overflow: 'clip',
        '@media (forced-colors: active)': { outline: '1px solid CanvasText' },
      }}>
        <Box sx={{ position: 'absolute', insetBlock: 0, left: 0, width: at(Math.min(remaining, goal)), bgcolor: PLANNING_COLORS.scheduled }} />
        <Box sx={{ position: 'absolute', insetBlock: 0, left: at(goal), width: at(flexible), background: PLANNING_COLORS.flexible }} />
        {remaining > goal ? <Box sx={{ position: 'absolute', insetBlock: 0, left: at(goal), width: at(remaining - goal), bgcolor: PLANNING_COLORS.over }} /> : null}
        {reserve > 0 ? <Box sx={{ position: 'absolute', insetBlock: 0, left: at(remaining), width: at(reserve), background: PLANNING_COLORS.projected }} /> : null}
        <Box sx={{ ...meterLineSx, left: at(goal) }} />
        {showDeliveryLine ? <Box sx={{ ...meterLineSx, left: at(capacity), borderLeftStyle: 'dashed' }} /> : null}
      </Box>
      <MeterTick percent={percent(capacity)} side="below">
        <Link component="button" type="button" onClick={onExplain} sx={{ typography: 'body-sm', minBlockSize: 24 }}>
          Expected delivery <b>{formatPoints(capacity)}</b>
        </Link>
      </MeterTick>
    </Box>
  )
}

function LegendButton({ onClick, children, ref }: { onClick: () => void; children: ReactNode; ref?: Ref<HTMLButtonElement> }) {
  return <Link ref={ref} component="button" type="button" onClick={onClick} sx={{ ...legendItemSx, typography: 'body-sm', minBlockSize: 24 }}>{children}</Link>
}

function Summary({ plan, summary, scheduledPending, onFill, onShowWork, onExplain, headStartReturnRef }: Pick<Props, 'plan' | 'summary' | 'scheduledPending' | 'onFill' | 'onShowWork' | 'onExplain' | 'headStartReturnRef'>) {
  const { load, headStart, remaining, goal, capacity, flexible, commitmentRate, unestimated, reserve, carryOver } = plan
  if (!plan.rows.some((row) => row.forecast !== null)) {
    const noParticipants = !plan.rows.length && plan.excluded.size > 0
    return (
      <Box component="section" aria-labelledby="sprint-plan-summary" sx={cardSx}>
        <Typography variant="headline-sm" render={<h2 id="sprint-plan-summary" />} sx={{ m: 0 }}>
          {noParticipants ? 'No forecast for the selected developers' : 'Not enough history to recommend a commitment'}
        </Typography>
        <Typography variant="body-md">A forecast needs at least one included developer with working days and work attributed to them in the available sprints.</Typography>
        <LegendButton onClick={() => onShowWork({ kind: 'all' })}>Scheduled work · {formatPoints(load)} points</LegendButton>
      </Box>
    )
  }
  const projection = carryOver?.status === 'ready' ? carryOver : null
  const scheduledGap = roundPoints(goal - remaining)
  const scheduledOver = scheduledGap < 0
  const gap = roundPoints(plan.gap)
  const deliveryExcess = roundPoints(remaining + reserve - capacity)
  const comparison = projection
    ? `${scheduledOver ? 'over' : 'below'} commitment before carry-over`
    : scheduledOver ? 'over the recommended commitment' : 'left to plan'
  return (
    <Box component="section" aria-labelledby="sprint-plan-summary" sx={cardSx}>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
        <Box sx={{ display: 'grid', gap: 0.5, flex: '1 1 26rem', minInlineSize: 0 }}>
          <Typography variant="headline-sm" render={<h2 id="sprint-plan-summary" />} sx={{ m: 0, textWrap: 'balance' }}>
            {scheduledGap === 0 ? (projection ? 'At commitment before carry-over' : 'Right at the recommended commitment') : (
              <>
                <Box component="span" sx={{ color: scheduledOver ? 'var(--stratakit-color-text-attention-base)' : 'var(--stratakit-color-text-positive-base)', fontVariantNumeric: 'tabular-nums' }}>
                  {Math.abs(scheduledGap)}
                </Box>
                {Math.abs(scheduledGap) === 1 ? ' point ' : ' points '}{comparison}
              </>
            )}
          </Typography>
          <Typography variant="body-md">
            {projection ? (
              <>
                {describeCarryOverRoom(plan)} Current carry-over projection: <b>{formatPointCount(reserve)}</b>
                {gap > 0 ? `, leaving ${formatPointCount(gap)} for new work within the commitment`
                  : gap === 0 && reserve > 0 ? ', which would meet the commitment' : null}.
              </>
            ) : (
              <>{formatPoints(remaining)} {headStart?.credit ? 'estimated remaining' : 'scheduled'} against a recommended kickoff commitment of <b>{formatPointCount(goal)}</b>.</>
            )}
          </Typography>
        </Box>
        {gap < 0
          ? <Button variant="outlined" onClick={() => onShowWork({ kind: 'all' })}>Review scheduled work</Button>
          : gap > 0 && onFill ? <Button variant="contained" onClick={onFill} disabled={scheduledPending}>Fill from backlog</Button> : null}
      </Box>
      <CommitmentMeter plan={plan} onExplain={onExplain} />
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', columnGap: 2, rowGap: 0.75 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 2, rowGap: 0.5, typography: 'body-sm' }}>
          <LegendButton ref={headStart ? undefined : headStartReturnRef} onClick={() => onShowWork({ kind: 'all' })}>
            {!scheduledOver && !headStart?.credit ? <Box component="span" sx={swatchSx(PLANNING_COLORS.scheduled)} /> : null}
            Scheduled <b>{formatPoints(load)}</b>
          </LegendButton>
          {headStart?.credit ? (
            <>
              <LegendButton ref={headStartReturnRef} onClick={() => onShowWork({ kind: 'underway' })}>Head start <b>−{formatPoints(headStart.credit)}</b></LegendButton>
              <Box component="span" sx={legendItemSx}>
                {!scheduledOver ? <Box component="span" sx={swatchSx(PLANNING_COLORS.scheduled)} /> : null}
                Estimated remaining <b>{formatPoints(remaining)}</b>
              </Box>
            </>
          ) : null}
          {scheduledOver ? (
            <>
              {goal > 0 ? (
                <Box component="span" sx={legendItemSx}>
                  <Box component="span" sx={swatchSx(PLANNING_COLORS.scheduled)} />Within commitment <b>{formatPoints(goal)}</b>
                </Box>
              ) : null}
              <Box component="span" sx={legendItemSx}>
                <Box component="span" sx={swatchSx(PLANNING_COLORS.over)} />Above commitment <b>{-scheduledGap}</b>
              </Box>
            </>
          ) : null}
          {projection ? (
            <LegendButton onClick={onExplain}>
              <Box component="span" sx={swatchSx(PLANNING_COLORS.projected)} />Projected carry-over <b>{formatPoints(reserve)}</b>
            </LegendButton>
          ) : null}
          <Box component="span" sx={legendItemSx}>
            <Box component="span" sx={swatchSx(PLANNING_COLORS.flexible)} />Planned buffer <b>{formatPoints(flexible)}</b>
          </Box>
        </Box>
        <Link component="button" type="button" onClick={onExplain} sx={{ typography: 'body-sm', minBlockSize: 24 }}>Why this recommendation?</Link>
      </Box>
      {headStart ? (
        <Typography variant="body-sm" color="text.secondary" role="status" sx={headStart.credit ? visuallyHiddenSx : undefined}>
          {headStart.credit ? `Head start: ${formatPointCount(headStart.credit)}. ${formatPointCount(remaining)} estimated remaining.` : (
            <>
              <LegendButton ref={headStartReturnRef} onClick={() => onShowWork({ kind: 'underway' })}>Head start · {plural(headStart.byItem.size, 'item')}</LegendButton>
              {` already underway (${formatPointCount(headStart.effort)}). ${describeHeadStart(headStart)}`}
            </>
          )}
        </Typography>
      ) : null}
      {projection ? (
        <Typography variant="body-sm" color="text.secondary">
          {projection.tentative ? <b>Tentative estimate · </b> : null}
          {projection.from} is on pace to finish {projection.projectedPercent}% of its effort.
          {projection.calibrated && formatPoints(projection.raw) !== formatPoints(reserve)
            ? ` Past sprints adjust the carry-over estimate from ${formatPoints(projection.raw)} to ${formatPoints(reserve)} points.` : ''}
          {projection.unestimated ? ` ${plural(projection.unestimated, 'open item has', 'open items have')} no estimate and won’t count toward carry-over.` : ''}
        </Typography>
      ) : carryOver?.status === 'unavailable' ? (
        <Typography variant="body-sm" color="text.secondary" role="status">
          Carry-over not included. {carryOver.reason}
        </Typography>
      ) : null}
      <Typography variant="body-sm" color="text.secondary">
        {summary.commitmentRate === null
          ? 'Past sprints had no estimated kickoff work to measure, so the commitment uses all of expected delivery.'
          : `The commitment is ${formatShare(commitmentRate)} of expected delivery: the median share of kickoff plans completed by Monday over the last ${plural(summary.sprints.length, 'sprint')}.`}
        {' '}The planned buffer is for work that comes up mid-sprint. It isn&apos;t a measure of remaining capacity.
      </Typography>
      {gap < 0 ? (
        <Alert severity="warning">
          {reserve > 0 ? 'With projected carry-over, the plan would be' : headStart?.credit ? 'Estimated remaining work is' : 'Scheduled work is'}
          {deliveryExcess > 0
            ? ` ${plural(deliveryExcess, 'point')} beyond expected delivery.`
            : ` ${describeCommitmentGap(gap)}, using the planned buffer.`}
          {' '}Consider what can wait before adding more.
        </Alert>
      ) : null}
      {unestimated ? (
        <Typography variant="body-sm" color="text.secondary">
          {plural(unestimated, 'scheduled item has', 'scheduled items have')} no effort estimate and {unestimated === 1 ? 'counts' : 'count'} as 0.
        </Typography>
      ) : null}
    </Box>
  )
}

function WorkloadBar({ status, row }: { status: WorkloadStatus; row: PlanRow }) {
  const fill = getWorkloadFill(row)
  const projected = row.reserve > 0 ? fill * row.reserve / getWorkloadTotal(row) : 0
  return (
    <Box sx={{
      display: 'grid', gridTemplateColumns: 'minmax(80px, 1fr) minmax(12ch, auto)', alignItems: 'center', gap: 1.5, width: '100%',
      '@container (max-width: 480px)': { gridTemplateColumns: '1fr', gap: 0.5 },
    }}>
      <Box aria-hidden="true" sx={{ display: 'flex', height: 10, borderRadius: 0.5, bgcolor: METER_TRACK_COLOR, overflow: 'hidden' }}>
        <Box sx={{ width: `${(fill - projected) * 100}%`, bgcolor: status === 'above' ? PLANNING_COLORS.over : PLANNING_COLORS.scheduled }} />
        {projected > 0 ? <Box sx={{ width: `${projected * 100}%`, background: PLANNING_COLORS.projected }} /> : null}
      </Box>
      <Typography variant="body-sm" component="span" sx={{ textAlign: 'start', color: STATUS_TEXT_COLOR[status] }}>
        {WORKLOAD_LABELS[status]}
      </Typography>
    </Box>
  )
}

function Workload({ plan, onShowWork, onAdjustAvailability, onChooseDevelopers }: Pick<Props, 'plan' | 'onShowWork' | 'onAdjustAvailability' | 'onChooseDevelopers'>) {
  const { rows, otherItems, excluded, reassignIds } = plan
  return (
    <Box component="section" aria-labelledby="sprint-plan-workload" sx={{ display: 'grid', gap: 1, alignContent: 'start', minWidth: 0, containerType: 'inline-size' }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 1, flexWrap: 'wrap' }}>
        <Typography variant="body-lg" render={<h2 id="sprint-plan-workload" />} sx={{ m: 0, fontWeight: 600 }}>Team workload</Typography>
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
          {onChooseDevelopers ? (
            <Link component="button" type="button" onClick={onChooseDevelopers} sx={{ typography: 'body-sm' }}>
              Choose developers{excluded.size ? ` (${excluded.size} excluded)` : ''}
            </Link>
          ) : null}
          {onAdjustAvailability ? <Link component="button" type="button" onClick={onAdjustAvailability} sx={{ typography: 'body-sm' }}>Adjust availability</Link> : null}
        </Box>
      </Box>
      <Typography variant="body-sm" color="text.secondary">
        Each bar compares work with that person&apos;s share of the recommended commitment.
        {plan.headStart?.credit ? ' Solid bars show assigned work after any head start.' : ''}
        {plan.reserve > 0 ? ' Stripes estimate carry-over from open work. Select a bar to see scheduled items only.' : ''}
        {' '}Individual throughput isn&apos;t shown.
      </Typography>
      {reassignIds.size ? (
        <Alert severity="warning">
          <Link component="button" type="button" onClick={() => onShowWork({ kind: 'other' })}>
            {plural(reassignIds.size, 'item needs', 'items need')} reassignment
          </Link>
          {' '}because the assignee is excluded this sprint. This work still counts as scheduled.
        </Alert>
      ) : null}
      {rows.length || otherItems.length ? (
        <Table size="small" aria-labelledby="sprint-plan-workload"
          sx={{ '@container (max-width: 480px)': { '& th, & td': { whiteSpace: 'normal', overflowWrap: 'anywhere', width: 'auto' } } }}>
          <TableHead>
            <TableRow>
              <TableCell>Team member</TableCell>
              <TableCell>Work compared with their share</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((row) => {
              const status = getWorkloadStatus(row)
              return (
                <TableRow key={row.member.id ?? row.member.displayName}>
                  <TableCell component="th" scope="row" sx={{ whiteSpace: 'nowrap', width: '1%' }}>
                    <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
                      <AdoAvatar alt="" src={row.member.imageUrl} sx={{ width: 20, height: 20, fontSize: 10 }}>
                        {row.member.displayName.trim().charAt(0).toUpperCase()}
                      </AdoAvatar>
                      {row.member.displayName}
                    </Box>
                  </TableCell>
                  <TableCell>
                    <ButtonBase
                      nativeButton
                      onClick={() => onShowWork({ kind: 'member', member: row.member })}
                      aria-label={`${row.member.displayName}: ${WORKLOAD_LABELS[status]}.${row.headStart ? ' Adjusted for a head start.' : ''}${row.reserve ? ' Includes projected carry-over.' : ''} ${plural(row.items.length, 'item')} assigned. View assigned work.`}
                      sx={{ width: '100%', justifyContent: 'stretch', borderRadius: 0.5, p: 0.5, m: -0.5, '&:hover': { bgcolor: 'action.hover' }, '&.Mui-focusVisible': { outline: '2px solid var(--stratakit-color-border-accent-strong)' } }}
                    >
                      <WorkloadBar status={status} row={row} />
                    </ButtonBase>
                  </TableCell>
                </TableRow>
              )
            })}
            {otherItems.length ? (
              <TableRow>
                <TableCell component="th" scope="row" sx={{ whiteSpace: 'nowrap', color: 'text.secondary' }}>Unassigned and others</TableCell>
                <TableCell>
                  <Link component="button" type="button" onClick={() => onShowWork({ kind: 'other' })} sx={{ typography: 'body-sm' }}>
                    Review {plural(otherItems.length, 'item')}
                  </Link>
                </TableCell>
              </TableRow>
            ) : null}
          </TableBody>
        </Table>
      ) : (
        <Typography color="text.secondary">No included developer has history to forecast or work in this sprint yet.</Typography>
      )}
      <Typography variant="caption-md" color="text.secondary">
        Shares come from each person&apos;s own recent history and days off, so the bars aren&apos;t comparable between people.
        {plan.hasUnallocatedReserve
          ? ' Some projected work has no included developer. It still counts toward the team total.' : ''}
      </Typography>
    </Box>
  )
}

const wideComparison = '@container (min-width: 25rem)'
const compactTextSx = { fontSize: 'var(--stratakit-font-size-body-sm)', lineHeight: 'var(--stratakit-line-height-body-sm)' }

function SprintAmount({ points, count, unestimated }: { points: number; count: number; unestimated: number }) {
  return (
    <Box sx={{ position: 'relative' }}>
      {plural(roundPoints(points), 'pt')}{unestimated ? <span aria-hidden="true">*</span> : null}
      <Typography variant="caption-md" component="div" color="text.secondary" sx={{ fontWeight: 400 }}>
        {plural(count, 'item')}
        {unestimated ? <Box component="span" sx={visuallyHiddenSx}>, {unestimated} without an estimate</Box> : null}
      </Typography>
    </Box>
  )
}

function RecentSprints({ summary, onExploreSprint }: Pick<Props, 'summary' | 'onExploreSprint'>) {
  const latest = summary.sprints.at(-1)
  if (!latest) return null
  const maxVelocity = Math.max(1, ...summary.sprints.map((signal) => signal.velocity))
  const hasUnestimated = summary.sprints.some((signal) => signal.unestimatedCompleted || signal.unestimatedAdded || signal.unestimatedCarried)
  const pattern = getSprintPattern(latest, summary)
  const kickoffShare = getCommitmentShare(latest.commitment)
  const { weekend } = latest.commitment
  return (
    <Box component="aside" aria-labelledby="sprint-plan-insight" sx={{
      ...cardSx, minWidth: 0, containerType: 'inline-size', bgcolor: 'var(--stratakit-color-bg-page-depth)',
    }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', columnGap: 1 }}>
        <Typography variant="body-lg" render={<h2 id="sprint-plan-insight" />} sx={{ m: 0, fontWeight: 600 }}>Recent sprints</Typography>
        {summary.sprints.length > 1 && summary.medianVelocity !== null ? (
          <Typography variant="body-sm" color="text.secondary">
            Median completed: <b>{plural(roundPoints(summary.medianVelocity), 'pt')}</b>
          </Typography>
        ) : null}
      </Box>
      <Table size="small" aria-labelledby="sprint-plan-insight" sx={{
        fontVariantNumeric: 'tabular-nums',
        '& th, & td': { px: 0.5, py: 0.75, whiteSpace: 'normal' },
        '& th:first-of-type': { pl: 0 },
        '& tr > :last-child': { pr: 0 },
        '& td': { verticalAlign: 'top', overflowWrap: 'anywhere' },
        '@container (max-width: 22rem)': { '& thead th': { ...compactTextSx, fontWeight: 600 } },
        '@container (max-width: 17rem)': { '& td, & button': compactTextSx },
      }}>
        <TableHead>
          <TableRow>
            <TableCell scope="col" sx={{ width: '23%', [wideComparison]: { width: '19%' } }}>Sprint</TableCell>
            <TableCell scope="col" align="right">Completed</TableCell>
            <TableCell scope="col" align="right" sx={{ width: '21%', [wideComparison]: { width: '18%' } }}>Added</TableCell>
            <TableCell scope="col" align="right" sx={{ width: '27%', [wideComparison]: { width: '22%' } }}>Carried over</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {summary.sprints.toReversed().map((signal) => {
            const { sprint, velocity } = signal
            const shortName = sprint.name.replace(/\s+\(\d{1,2}[./]\d{1,2}\s*[-–]\s*\d{1,2}[./]\d{1,2}\)$/, '')
            const prefix = /^\d+$/.test(shortName) ? 'Sprint ' : ''
            const label = `View ${prefix}${sprint.name} in History`
            return (
              <TableRow key={sprint.path}>
                <TableCell component="th" scope="row">
                  <AppTooltip title={label}>
                    <Link component="button" type="button" aria-label={label} onClick={() => onExploreSprint(sprint.path)}
                      sx={{ minBlockSize: 24, minInlineSize: 24, maxInlineSize: '100%', typography: 'body-sm', textAlign: 'start', overflowWrap: 'anywhere' }}>
                      {prefix}{shortName}
                    </Link>
                  </AppTooltip>
                  {signal === latest ? <Typography variant="caption-md" component="div" color="text.secondary">Latest</Typography> : null}
                </TableCell>
                <TableCell align="right" sx={{ fontWeight: 600 }}>
                  <Box sx={{
                    display: 'grid', alignItems: 'center', gap: 0.5,
                    [wideComparison]: { gridTemplateColumns: 'minmax(0, 1fr) 5rem', gap: 1 },
                  }}>
                    <SprintAmount points={velocity} count={signal.completed} unestimated={signal.unestimatedCompleted} />
                    <Box aria-hidden="true" sx={{ height: 6, borderRadius: 0.5, overflow: 'hidden', bgcolor: METER_TRACK_COLOR, [wideComparison]: { order: -1 } }}>
                      <Box sx={{
                        height: '100%', width: `${velocity / maxVelocity * 100}%`, bgcolor: PLANNING_COLORS.completed,
                        '@media (forced-colors: active)': { forcedColorAdjust: 'none', bgcolor: 'Highlight' },
                      }} />
                    </Box>
                  </Box>
                </TableCell>
                <TableCell align="right">
                  <SprintAmount points={signal.addedEffort} count={signal.added} unestimated={signal.unestimatedAdded} />
                </TableCell>
                <TableCell align="right">
                  <SprintAmount points={signal.carriedEffort} count={signal.carried} unestimated={signal.unestimatedCarried} />
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
      {hasUnestimated ? (
        <Typography variant="caption-md" color="text.secondary">* Items without estimates are counted but add no points.</Typography>
      ) : null}
      {kickoffShare !== null ? (
        <Typography variant="body-sm" color="text.secondary">
          Latest kickoff plan: <b>{formatShare(kickoffShare)}</b> done by Monday
          {weekend ? `, including ${formatPointCount(weekend)} of carry-over that QA finished after close-out` : ''}.
        </Typography>
      ) : null}
      {pattern !== 'typical' ? (
        <Typography variant="body-sm">
          {pattern === 'stretched'
            ? 'Last sprint, both added and carried-over item counts were above their medians. Consider splitting large items or handing off work sooner.'
            : `Last sprint, ${formatShare(latest.velocityAdded / latest.velocity)} of completed points came from additions. With no more items carried over than usual, there may be room to plan more at kickoff.`}
        </Typography>
      ) : null}
    </Box>
  )
}

/** The plan for one sprint: how much to commit at kickoff, how much is scheduled, and where there's room. */
export function SprintPlanView(props: Props) {
  const { plan, target, planningSprints, onTargetChange, scheduled, scheduledPending, onRefreshScheduled, teamDaysOff, onAdjustAvailability } = props
  const developerDays = `${plural(plan.developerDays, 'developer day')}${teamDaysOff ? ` · ${plural(teamDaysOff, 'team day')} off` : ''}`
  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
          <FormControl sx={{ minWidth: 180 }}>
            <Select
              aria-label="Sprint to plan"
              value={target.path}
              renderValue={() => target.name}
              onChange={(event) => onTargetChange(readStringSelectValue(event.target.value))}
            >
              {planningSprints.map((option) => (
                <MenuItem key={option.path} value={option.path}>
                  {option.name}
                  <Typography variant="body-sm" color="text.secondary" component="span" sx={{ ml: 1 }}>
                    {formatDay(option.startDate)} – {formatDay(option.finishDate)}{option.timeFrame === 'current' ? ' · Current' : ''}
                  </Typography>
                </MenuItem>
              ))}
            </Select>
          </FormControl>
          <Typography variant="body-sm" color="text.secondary">{formatDay(target.startDate)} – {formatDay(target.finishDate)}</Typography>
          {onAdjustAvailability ? (
            <Button variant="text" size="small" startIcon={<Icon href={svgCalendar} />} onClick={onAdjustAvailability}>
              {developerDays}
            </Button>
          ) : <Typography variant="body-sm">{developerDays}</Typography>}
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
          <Typography variant="body-sm" color="text.secondary" role="status">
            {scheduledPending ? 'Checking scheduled work…' : describeRefresh(scheduled, plan.load)}
          </Typography>
          <Button
            variant="outlined"
            size="small"
            onClick={onRefreshScheduled}
            disabled={scheduledPending}
            startIcon={scheduledPending ? <CircularProgress size={14} aria-hidden="true" /> : <Icon href={svgCloudSync} />}
          >
            Refresh scheduled work
          </Button>
        </Box>
      </Box>
      <Summary {...props} />
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 2fr) minmax(280px, 1fr)' }, gap: 2, alignItems: 'start' }}>
        <Workload {...props} />
        <RecentSprints {...props} />
      </Box>
    </Box>
  )
}
