import { useEffect, useRef, type Ref } from 'react'
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  FormControl,
  InputLabel,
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
import svgWindowPopout from '@stratakit/icons/window-popout.svg'
import type { TeamMember } from '../../../ado/types'
import { workItemUrlFor } from '../../../ado/workItemPatch'
import type { TeamProfile } from '../../../appSettings'
import type { BaselineEntry } from '../hooks/useSprintPlanningData'
import {
  RETROSPECTIVE_OUTCOME_LABELS,
  RETROSPECTIVE_UNASSIGNED_LABEL,
  describeRetrospectiveOutcome,
  describeRetrospectiveScope,
  formatRetrospectiveDay as formatDay,
  getDailyScopeChanges,
  type ScopeChange,
} from '../utils/retrospectiveDisplay'
import { readStringSelectValue } from '../utils/selectValues'
import { getCommitmentShare, getSprintPattern, type BaselineSummary, type SprintPattern, type SprintSignal } from '../utils/sprintPlanning'
import type { RetrospectiveItem, RetrospectiveSprint, SprintRetrospective } from '../utils/sprintRetrospective'
import { AttentionBar } from './AttentionBar'
import { visuallyHiddenSx } from './developmentCardDisplay'
import { METER_TRACK_COLOR, dimmedRowsSx, stickyHeadCellSx } from './workItemTableDisplay'
import {
  HISTORY_FACETS,
  OTHER_DEVELOPERS,
  PLANNING_COLORS,
  formatPoints,
  formatShare,
  matchesHistoryFacet,
  memberKey,
  plural,
  type HistoryFacet,
} from './sprintPlanningDisplay'

const ITEM_NOUN = ['work item', 'work items'] as const

const sectionSx: SxProps<Theme> = { minWidth: 0, border: 1, borderColor: 'divider', borderRadius: 1, p: 2, display: 'grid', gap: 1.5, bgcolor: 'background.paper' }
const headingSx: SxProps<Theme> = { m: 0, fontWeight: 600 }
const numberSx: SxProps<Theme> = { fontVariantNumeric: 'tabular-nums' }
const linkButtonSx: SxProps<Theme> = { minWidth: 0, px: 0.5, fontVariantNumeric: 'tabular-nums' }

const PATTERN_QUESTIONS: Record<SprintPattern, string> = {
  stretched: 'Additions and carry-over both ran above typical. Were some items too big to finish while others ran out of planned work?',
  underfilled: 'More of the delivered effort than usual came from added work, while carry-over stayed typical. Was the kickoff plan light?',
  typical: 'Which of the additions could have been planned at kickoff?',
}

type Entry = { sprint: RetrospectiveSprint; entry?: BaselineEntry }

export type SprintHistoryViewProps = {
  team: TeamProfile
  entries: readonly Entry[]
  summary: BaselineSummary
  selected: { sprint: RetrospectiveSprint; retrospective: SprintRetrospective } | null
  detailRef: Ref<HTMLElement>
  onSelect: (path: string) => void
  /** Sorted items that pass the day, quick and developer filters. */
  items: readonly RetrospectiveItem[]
  totalItems: number
  facetCounts: Record<HistoryFacet, number>
  activeFacet: HistoryFacet | null
  onFacetChange: (facet: HistoryFacet | null) => void
  scopeFilter: ScopeChange | null
  onScopeFilterChange: (change: ScopeChange | null) => void
  developers: readonly TeamMember[]
  developerFilter: string
  onDeveloperFilterChange: (value: string) => void
  developerName: (item: RetrospectiveItem) => string | undefined
  onRetry: (sprint: RetrospectiveSprint) => void
}

function Median({ label, value }: { label: string; value: string }) {
  return (
    <Box sx={{ display: 'grid', gap: 0.25 }}>
      <Typography variant="body-sm" color="text.secondary">{label}</Typography>
      <Typography variant="headline-sm" render={<p />} sx={{ m: 0, ...numberSx }}>{value}</Typography>
    </Box>
  )
}

const formatMedian = (value: number | null) => value === null ? '—' : formatPoints(value)

function TypicalSprint({ summary }: { summary: BaselineSummary }) {
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'end', justifyContent: 'space-between', gap: 2 }}>
      <Box>
        <Typography variant="body-lg" render={<h2 id="history-typical-heading" />} sx={headingSx}>Typical sprint</Typography>
        <Typography variant="body-sm" color="text.secondary">
          Team medians across {plural(summary.sprints.length, 'sprint')}
          {summary.meanVelocity === null ? '' : ` · Mean velocity ${formatPoints(summary.meanVelocity)}`}
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 3, rowGap: 1 }}>
        <Median label="Velocity · pts" value={formatMedian(summary.medianVelocity)} />
        <Median label="Kickoff plan done" value={summary.commitmentRate === null ? '—' : formatShare(summary.commitmentRate)} />
        <Median label="Added · items" value={formatMedian(summary.medianAdded)} />
        <Median label="Moved out" value={formatMedian(summary.medianMovedOut)} />
        <Median label="Carried over" value={formatMedian(summary.medianCarried)} />
      </Box>
    </Box>
  )
}

function SprintTable({ entries, signals, maxVelocity, selectedPath, onSelect, onShowFacet, onRetry }: {
  entries: readonly Entry[]
  signals: ReadonlyMap<string, SprintSignal>
  maxVelocity: number
  selectedPath: string | null
  onSelect: (path: string) => void
  onShowFacet: (path: string, facet: HistoryFacet) => void
  onRetry: (sprint: RetrospectiveSprint) => void
}) {
  return (
    <Box sx={{ overflowX: 'auto' }}>
      <Table size="small" aria-label="Completed effort, kickoff plan and movement by sprint">
        <TableHead>
          <TableRow>
            <TableCell>Sprint</TableCell>
            <TableCell sx={{ minWidth: 180 }}>Completed effort</TableCell>
            <TableCell align="right">Velocity</TableCell>
            <TableCell align="right">Kickoff plan done</TableCell>
            <TableCell align="right">Added</TableCell>
            <TableCell align="right">Moved out</TableCell>
            <TableCell align="right">Carried over</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {entries.map(({ sprint, entry }) => {
            const signal = signals.get(sprint.path)
            const selected = sprint.path === selectedPath
            const share = signal ? getCommitmentShare(signal.commitment) : null
            const count = (value: number, facet: HistoryFacet, label: string, prefix = '') => (
              <Button variant="text" size="small" sx={linkButtonSx} onClick={() => onShowFacet(sprint.path, facet)}
                aria-label={`${sprint.name}: ${plural(value, label)}`}>
                {prefix}{value}
              </Button>
            )
            return (
              <TableRow key={sprint.path} selected={selected}>
                <TableCell component="th" scope="row" sx={{ whiteSpace: 'nowrap' }}>
                  {signal ? (
                    <Button variant="text" size="small" sx={{ ...linkButtonSx, fontWeight: selected ? 700 : undefined }} aria-pressed={selected} onClick={() => onSelect(sprint.path)}>
                      {sprint.name}
                    </Button>
                  ) : sprint.name}
                </TableCell>
                {!entry ? (
                  <TableCell colSpan={6}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: 'text.secondary' }}>
                      <CircularProgress size={12} aria-hidden="true" />Reading…
                    </Box>
                  </TableCell>
                ) : entry.status === 'error' ? (
                  <TableCell colSpan={6}>
                    <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                      <Typography variant="body-sm" color="text.secondary">Couldn&apos;t be read, so it&apos;s left out. {entry.message}</Typography>
                      <Button size="small" onClick={() => onRetry(sprint)}>Retry</Button>
                    </Box>
                  </TableCell>
                ) : signal ? (
                  <>
                    <TableCell>
                      <Box sx={{ display: 'flex', height: 10, borderRadius: 0.5, overflow: 'hidden', bgcolor: METER_TRACK_COLOR }} aria-hidden="true">
                        <Box sx={{ width: `${(signal.velocity - signal.velocityAdded) / maxVelocity * 100}%`, bgcolor: PLANNING_COLORS.planned }} />
                        <Box sx={{ width: `${signal.velocityAdded / maxVelocity * 100}%`, bgcolor: PLANNING_COLORS.added }} />
                      </Box>
                      <Box component="span" sx={visuallyHiddenSx}>
                        {formatPoints(signal.velocity - signal.velocityAdded)} planned, {formatPoints(signal.velocityAdded)} added
                      </Box>
                    </TableCell>
                    <TableCell align="right" sx={{ ...numberSx, fontWeight: 600 }}>{formatPoints(signal.velocity)}</TableCell>
                    <TableCell align="right" sx={numberSx}>{share === null ? '—' : formatShare(share)}</TableCell>
                    <TableCell align="right">{count(signal.added, 'added', 'added item', '+')}</TableCell>
                    <TableCell align="right">{count(signal.movedOut, 'moved-out', 'item moved out', '\u2212')}</TableCell>
                    <TableCell align="right">{count(signal.carried, 'carried-over', 'item carried over')}</TableCell>
                  </>
                ) : <TableCell colSpan={6} />}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </Box>
  )
}

function ScopeTimeline({ retrospective, onSelect }: { retrospective: SprintRetrospective; onSelect: (change: ScopeChange) => void }) {
  const days = getDailyScopeChanges(retrospective)
  const max = Math.max(0, ...days.map((day) => Math.max(day.added, day['moved-out'])))
  if (!max) return null
  const finishedFirst = retrospective.items.filter((item) => item.addedAt !== undefined
    && (item.outcome === 'already-done' || (item.completedAt !== undefined && item.completedAt < item.addedAt))).length
  return (
    <Box component="details" sx={{ minWidth: 0, '& > summary': { cursor: 'pointer', fontWeight: 600 } }}>
      <summary>Explore scope changes by day</summary>
      <Box sx={{ overflowX: 'auto', my: 1 }}>
        <Table size="small" sx={{ '& td, & th': { px: 0.5, py: 0.25, whiteSpace: 'nowrap' } }}>
          <Box component="caption" sx={visuallyHiddenSx}>Scope changes by day in {retrospective.sprint.name}</Box>
          <TableHead>
            <TableRow>
              <TableCell scope="col">Items</TableCell>
              {days.map(({ day }) => <TableCell key={day} scope="col" align="center">{formatDay(day)}</TableCell>)}
            </TableRow>
          </TableHead>
          <TableBody>
            {(['added', 'moved-out'] as const).map((kind) => {
              const added = kind === 'added'
              const label = added ? 'Added' : 'Moved out'
              return (
                <TableRow key={kind}>
                  <TableCell component="th" scope="row">{label}</TableCell>
                  {days.map((counts) => {
                    const count = counts[kind]
                    const text = `${added ? '+' : '\u2212'}${count}`
                    const bar = <Box component="span" aria-hidden="true" sx={{
                      width: '60%', height: `${count / max * 3}rem`, minHeight: 2, borderRadius: 0.25,
                      bgcolor: added ? PLANNING_COLORS.added : PLANNING_COLORS.over,
                    }} />
                    return (
                      <TableCell key={counts.day} align="center" sx={{ verticalAlign: added ? 'bottom' : 'top' }}>
                        {count ? (
                          <Button size="small" variant="text" aria-label={`${formatDay(counts.day)}: ${label} ${text}`}
                            onClick={() => onSelect({ day: counts.day, kind })} sx={{ ...linkButtonSx, width: '100%' }}>
                            <Box component="span" sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: '100%' }}>
                              {added ? text : bar}
                              {added ? bar : text}
                            </Box>
                          </Button>
                        ) : <Box component="span" sx={visuallyHiddenSx}>0</Box>}
                      </TableCell>
                    )
                  })}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </Box>
      <Typography variant="body-sm" color="text.secondary">
        Select a bar to filter the work items. Carry-over is separate from work moved out.
        {finishedFirst ? ` ${plural(finishedFirst, 'item was', 'items were')} added after completion, which may reflect close-out rather than new demand.` : ''}
      </Typography>
    </Box>
  )
}

function SprintDetail({ ref, team, retrospective, signal, summary, developerName, onShowFacet, onShowDay }: {
  ref: Ref<HTMLElement>
  team: TeamProfile
  retrospective: SprintRetrospective
  signal: SprintSignal
  summary: BaselineSummary
  developerName: (item: RetrospectiveItem) => string | undefined
  onShowFacet: (facet: HistoryFacet) => void
  onShowDay: (change: ScopeChange) => void
}) {
  const { sprint, items } = retrospective
  const { commitment } = signal
  const share = getCommitmentShare(commitment)
  const planned = items.filter((item) => item.planned).length
  const closedAtKickoff = items.filter((item) => item.planned && (item.outcome === 'already-done' || item.outcome === 'between-sprints')).length
  const growth = signal.added - signal.movedOut
  const plannedVelocity = signal.velocity - signal.velocityAdded
  const weekendItems = items.filter((item) => item.weekendDoneAt !== undefined)
  const betweenItems = items.filter((item) => item.outcome === 'between-sprints')
  const facetButton = (facet: HistoryFacet, text: string) => (
    <Button variant="text" size="small" sx={linkButtonSx} onClick={() => onShowFacet(facet)}>{text}</Button>
  )
  return (
    <Box component="section" ref={ref} tabIndex={-1} aria-labelledby="history-detail-heading" sx={{ ...sectionSx, scrollMarginTop: 8 }}>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 1 }}>
        <Typography variant="body-lg" render={<h2 id="history-detail-heading" />} sx={headingSx}>
          {sprint.name}
          <Typography variant="body-sm" color="text.secondary" component="span" sx={{ ml: 1, fontWeight: 400 }}>
            {formatDay(sprint.startDate)} – {formatDay(sprint.finishDate)}
          </Typography>
        </Typography>
        {facetButton('completed', `${plural(signal.completed, 'item')} completed · ${formatPoints(signal.velocity)} pts`)}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 3 }}>
        <Box sx={{ display: 'grid', gap: 0.75, alignContent: 'start' }}>
          <Typography variant="body-md" render={<h3 />} sx={headingSx}>
            {share === null ? 'No estimated kickoff plan to measure' : `${formatShare(share)} of the kickoff plan completed by Monday`}
          </Typography>
          <Typography variant="body-sm" color="text.secondary">
            {formatPoints(commitment.completed)} of {formatPoints(commitment.committed)} estimated kickoff points
            {commitment.weekend ? `, including ${formatPoints(commitment.weekend)} finished by QA after close-out` : ''}.
            {commitment.unestimated ? ` ${plural(commitment.unestimated, 'kickoff item')} without an estimate ${commitment.unestimated === 1 ? 'is' : 'are'} left out.` : ''}
          </Typography>
          <Box sx={{ display: 'flex', height: 10, borderRadius: 0.5, overflow: 'hidden', bgcolor: METER_TRACK_COLOR, mt: 0.5 }} aria-hidden="true">
            <Box sx={{ flex: plannedVelocity, bgcolor: PLANNING_COLORS.planned }} />
            <Box sx={{ flex: signal.velocityAdded, bgcolor: PLANNING_COLORS.added }} />
          </Box>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 1 }}>
            <Typography variant="body-sm">{formatPoints(plannedVelocity)} pts of planned work completed</Typography>
            <Typography variant="body-sm">{formatPoints(signal.velocityAdded)} pts of added work completed</Typography>
          </Box>
          <Typography variant="body-sm" color="text.secondary">
            Added work is delivered on top of the kickoff plan; it doesn&apos;t lower the kickoff completion rate.
          </Typography>
        </Box>
        <Box sx={{ display: 'grid', gap: 0.75, alignContent: 'start' }}>
          <Typography variant="body-md" render={<h3 />} sx={headingSx}>
            {growth === 0 ? 'Scope held steady' : `Scope ${growth > 0 ? 'grew' : 'shrank'} by ${plural(Math.abs(growth), 'item')}`}
            {growth !== 0 && planned ? ` (${formatShare(Math.abs(growth) / planned)})` : ''}
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5 }}>
            {facetButton('planned', `${planned} at kickoff`)}
            {facetButton('added', `+${signal.added} added`)}
            {facetButton('moved-out', `\u2212${signal.movedOut} moved out`)}
            {facetButton('carried-over', `${signal.carried} carried over`)}
          </Box>
          {closedAtKickoff ? (
            <Typography variant="body-sm" color="text.secondary">
              {plural(closedAtKickoff, 'kickoff item was', 'kickoff items were')} already closed, so they don&apos;t count toward the kickoff plan.
            </Typography>
          ) : null}
          <Typography variant="body-md" sx={{ mt: 1 }}><b>For planning:</b> {PATTERN_QUESTIONS[getSprintPattern(signal, summary)]}</Typography>
        </Box>
      </Box>
      <ScopeTimeline retrospective={retrospective} onSelect={onShowDay} />
      {weekendItems.length || betweenItems.length ? (
        <Box component="details" sx={{ '& > summary': { cursor: 'pointer', fontWeight: 600 } }}>
          <summary>Friday close-out · {plural(weekendItems.length + betweenItems.length, 'item')} finished between sprints</summary>
          <Box sx={{ display: 'grid', gap: 1, mt: 1 }}>
            {weekendItems.length ? (
              <CloseoutList
                team={team}
                intro={`Carried out of ${sprint.name} and finished before the next sprint started. The forecast credits them to ${sprint.name}, as does the kickoff plan for those planned at kickoff; velocity doesn't.`}
                items={weekendItems}
                developerName={developerName}
              />
            ) : null}
            {betweenItems.length ? (
              <CloseoutList
                team={team}
                intro={`Carried into ${sprint.name} already finished, after the previous sprint closed. They count for the previous sprint, not this one.`}
                items={betweenItems}
                developerName={developerName}
              />
            ) : null}
          </Box>
        </Box>
      ) : null}
    </Box>
  )
}

function CloseoutList({ team, intro, items, developerName }: {
  team: TeamProfile
  intro: string
  items: readonly RetrospectiveItem[]
  developerName: (item: RetrospectiveItem) => string | undefined
}) {
  return (
    <Box>
      <Typography variant="body-sm" color="text.secondary">{intro}</Typography>
      <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
        {items.map((item) => (
          <li key={item.id}>
            <Typography variant="body-sm" component="span">
              <ItemLink team={team} item={item} /> · {developerName(item) ?? RETROSPECTIVE_UNASSIGNED_LABEL}
              {item.effort === undefined ? '' : ` · ${formatPoints(item.effort)} pts`}
            </Typography>
          </li>
        ))}
      </Box>
    </Box>
  )
}

function ItemLink({ team, item }: { team: TeamProfile; item: RetrospectiveItem }) {
  return (
    <>
      <Typography variant="body-sm" color="text.secondary" component="span" sx={{ mr: 0.75 }}>{item.workItemType} {item.id}</Typography>
      <Link href={workItemUrlFor(team, item.id)} target="_blank" rel="noopener noreferrer">
        {item.title}
        <Box component="span" sx={{ display: 'inline-flex', verticalAlign: 'text-bottom', ml: 0.5 }}><Icon href={svgWindowPopout} alt="" /></Box>
        <Box component="span" sx={visuallyHiddenSx}> (opens in a new tab)</Box>
      </Link>
    </>
  )
}

function ItemsTable({ team, items, activeFacet, developerName }: {
  team: TeamProfile
  items: readonly RetrospectiveItem[]
  activeFacet: HistoryFacet | null
  developerName: (item: RetrospectiveItem) => string | undefined
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  // Rows keep their order, so bring the first highlighted row to the top of the table instead.
  useEffect(() => {
    const scroller = scrollerRef.current
    const row = activeFacet ? scroller?.querySelector<HTMLElement>('tbody [data-emphasis="match"]') : null
    if (!scroller || !row) return
    const headHeight = scroller.querySelector('thead')?.getBoundingClientRect().height ?? 0
    scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - headHeight
  }, [activeFacet])

  return (
    <Box ref={scrollerRef} role="region" aria-labelledby="history-items-heading" tabIndex={0}
      sx={{ position: 'relative', overflow: 'auto', maxHeight: 'min(70vh, 640px)', border: 1, borderColor: 'divider', borderRadius: 1 }}>
      <Table stickyHeader size="small" sx={{ ...dimmedRowsSx, '& td': { verticalAlign: 'top' } }}>
        <TableHead>
          <TableRow>
            <TableCell sx={stickyHeadCellSx}>Work item</TableCell>
            <TableCell sx={stickyHeadCellSx}>Scope</TableCell>
            <TableCell sx={stickyHeadCellSx}>Outcome</TableCell>
            <TableCell sx={stickyHeadCellSx}>State</TableCell>
            <TableCell sx={stickyHeadCellSx}>Developer</TableCell>
            <TableCell sx={stickyHeadCellSx} align="right">Effort</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {items.map((item) => {
            const detail = describeRetrospectiveOutcome(item)
            const developer = developerName(item)
            return (
              <TableRow key={item.id} data-emphasis={activeFacet ? matchesHistoryFacet(item, activeFacet) ? 'match' : 'dim' : undefined}>
                <TableCell sx={{ minWidth: 260 }}><ItemLink team={team} item={item} /></TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{describeRetrospectiveScope(item)}</TableCell>
                <TableCell sx={{ minWidth: 160 }}>
                  <Box component="span" sx={{ fontWeight: 600 }}>{RETROSPECTIVE_OUTCOME_LABELS[item.outcome]}</Box>
                  {detail ? <Typography variant="body-sm" color="text.secondary" component="div">{detail}</Typography> : null}
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{item.state || '—'}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {developer ?? <Box component="span" sx={{ color: 'text.secondary' }}>{RETROSPECTIVE_UNASSIGNED_LABEL}</Box>}
                </TableCell>
                <TableCell align="right" sx={numberSx}>
                  {item.effort !== undefined ? formatPoints(item.effort) : <Box component="span" sx={{ color: 'text.secondary' }}>—</Box>}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </Box>
  )
}

/** The baseline sprints the forecast learns from, one sprint's detail, and its work items. */
export function SprintHistoryView({
  team, entries, summary, selected, detailRef, onSelect, items, totalItems, facetCounts, activeFacet, onFacetChange,
  scopeFilter, onScopeFilterChange, developers, developerFilter, onDeveloperFilterChange, developerName, onRetry,
}: SprintHistoryViewProps) {
  const itemsRef = useRef<HTMLElement>(null)
  const signals = new Map(summary.sprints.map((signal) => [signal.sprint.path, signal]))
  const maxVelocity = Math.max(1, ...summary.sprints.map((signal) => signal.velocity))
  const selectedSignal = selected ? signals.get(selected.sprint.path) : undefined
  const developerLabelId = 'history-developer-label'

  const revealItems = () => requestAnimationFrame(() => {
    itemsRef.current?.focus({ preventScroll: true })
    itemsRef.current?.scrollIntoView({ block: 'start' })
  })
  const showFacet = (path: string | null, facet: HistoryFacet) => {
    if (path && path !== selected?.sprint.path) onSelect(path)
    else onScopeFilterChange(null)
    onFacetChange(facet)
    revealItems()
  }

  return (
    <Box sx={{ display: 'grid', gap: 2 }}>
      <Box component="section" aria-labelledby="history-typical-heading" sx={sectionSx}>
        <TypicalSprint summary={summary} />
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <Typography variant="body-md" render={<h3 />} sx={headingSx}>Sprint history</Typography>
          <Box sx={{ display: 'flex', gap: 2 }} aria-hidden="true">
            <Typography variant="body-sm" sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <Box component="span" sx={{ width: 10, height: 10, borderRadius: 0.25, bgcolor: PLANNING_COLORS.planned }} />Planned work
            </Typography>
            <Typography variant="body-sm" sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <Box component="span" sx={{ width: 10, height: 10, borderRadius: 0.25, bgcolor: PLANNING_COLORS.added }} />Added work
            </Typography>
          </Box>
        </Box>
        <SprintTable
          entries={entries}
          signals={signals}
          maxVelocity={maxVelocity}
          selectedPath={selected?.sprint.path ?? null}
          onSelect={onSelect}
          onShowFacet={showFacet}
          onRetry={onRetry}
        />
        <Typography variant="body-sm" color="text.secondary">Select a sprint to review it, or a count to see those items.</Typography>
      </Box>

      {selected && selectedSignal ? (
        <SprintDetail
          ref={detailRef}
          team={team}
          retrospective={selected.retrospective}
          signal={selectedSignal}
          summary={summary}
          developerName={developerName}
          onShowFacet={(facet) => showFacet(null, facet)}
          onShowDay={(change) => {
            onScopeFilterChange(change)
            revealItems()
          }}
        />
      ) : null}

      {selected ? (
        <Box component="section" ref={itemsRef} tabIndex={-1} aria-labelledby="history-items-heading" sx={{ ...sectionSx, scrollMarginTop: 8 }}>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
            <Typography variant="body-lg" render={<h2 id="history-items-heading" />} sx={headingSx}>
              {selected.sprint.name} work items · {items.length === totalItems ? totalItems : `${items.length} of ${totalItems}`}
            </Typography>
            {scopeFilter ? (
              <Button size="small" variant="outlined" onClick={() => onScopeFilterChange(null)}>
                {scopeFilter.kind === 'added' ? 'Added' : 'Moved out'} {formatDay(scopeFilter.day)} · Clear day
              </Button>
            ) : null}
            <FormControl size="small" sx={{ minWidth: 200 }}>
              <InputLabel id={developerLabelId}>Developer</InputLabel>
              <Select labelId={developerLabelId} label="Developer" value={developerFilter} displayEmpty
                onChange={(event) => onDeveloperFilterChange(readStringSelectValue(event.target.value))}>
                <MenuItem value="">Everyone</MenuItem>
                {developers.map((member) => <MenuItem key={memberKey(member)} value={memberKey(member)}>{member.displayName}</MenuItem>)}
                <MenuItem value={OTHER_DEVELOPERS}>Others and unassigned</MenuItem>
              </Select>
            </FormControl>
          </Box>
          {selected.retrospective.unreadItemIds.length ? (
            <Alert severity="warning">
              History couldn&apos;t be read for {plural(selected.retrospective.unreadItemIds.length, 'work item')} ({selected.retrospective.unreadItemIds.join(', ')}), so they&apos;re left out. Refresh to try again.
            </Alert>
          ) : null}
          {totalItems ? (
            <>
              <AttentionBar
                label="Outcomes"
                facets={HISTORY_FACETS}
                facetCounts={facetCounts}
                totalItems={items.length}
                activeFacet={activeFacet}
                highlightedCount={activeFacet ? facetCounts[activeFacet] : 0}
                onChange={onFacetChange}
                itemNoun={ITEM_NOUN}
              />
              {items.length ? (
                <ItemsTable key={selected.sprint.path} team={team} items={items} activeFacet={activeFacet} developerName={developerName} />
              ) : (
                <Typography color="text.secondary">No work items match the filters.</Typography>
              )}
            </>
          ) : (
            <Typography color="text.secondary">No work items were in this sprint under the team&apos;s area path.</Typography>
          )}
          <Typography variant="body-sm" color="text.secondary">
            Developer is the last developer to hold the item before it went to testing, not necessarily who has it now.
          </Typography>
        </Box>
      ) : null}
    </Box>
  )
}
