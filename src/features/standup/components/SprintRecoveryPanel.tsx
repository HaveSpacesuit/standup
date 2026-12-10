import { useMemo, useState, type ReactNode } from 'react'
import { Box, Button, ButtonBase, IconButton, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgAdd from '@stratakit/icons/add.svg'
import svgCalendar from '@stratakit/icons/calendar.svg'
import svgChevronDown from '@stratakit/icons/chevron-down.svg'
import svgDismiss from '@stratakit/icons/dismiss.svg'
import svgFlag from '@stratakit/icons/flag.svg'
import svgGitBranch from '@stratakit/icons/git-branch.svg'
import svgHourglass from '@stratakit/icons/hourglass.svg'
import svgInfo from '@stratakit/icons/info.svg'
import svgInspection from '@stratakit/icons/inspection.svg'
import svgLock from '@stratakit/icons/lock.svg'
import svgPlay from '@stratakit/icons/play.svg'
import svgStatusSuccess from '@stratakit/icons/status-success.svg'
import svgTimeline from '@stratakit/icons/timeline.svg'
import type { IterationInfo } from '../../../ado/types'
import type { SprintScopeState } from '../hooks/useSprintScopeChanges'
import type { SprintRecoveryActions } from '../hooks/useSprintRecoveryActions'
import { parseDateOnly } from '../utils/dateOnly'
import { AT_RISK_PROJECTED_SHARE, ON_TRACK_PROJECTED_SHARE, projectShareWithout, type ReadySprintForecast } from '../utils/sprintForecast'
import { getSprintProgress, formatSprintDate } from '../utils/sprintDates'
import { getTrimRecheckDate, type RecoveryLever } from '../utils/sprintRecovery'
import type { SprintRecovery } from '../utils/sprintRecoveryInput'
import { MentionDialog, CompleteDialog, MoveDialog, type RecoveryDialog } from './SprintRecoveryDialogs'
import {
  AllHandledLine,
  AssignIntro,
  FinishIdeaRow,
  HandledLine,
  IntroLine,
  NoFitRow,
  PlacementRow,
  StalledIdeaRow,
  TrimList,
  TrimRow,
  type IdeaContext,
} from './SprintRecoveryIdeas'
import { ItemLine, LinkButton } from './SprintRecoveryParts'
import { formatShare, plural } from '../utils/sprintRecoveryText'

const LEVER_TITLE: Record<RecoveryLever, string> = {
  finish: 'Finish what’s nearly done',
  stalled: 'Blocked or stalled',
  assign: 'Hand out unassigned work',
  rebalance: 'Rebalance not-started work',
  trim: 'Trim scope',
}

const WALK_TITLE: Record<RecoveryLever, string> = {
  finish: 'Nearly done',
  stalled: 'Blocked or stalled',
  assign: 'Unassigned work',
  rebalance: 'Rebalance',
  trim: 'Trim scope',
}

const LEVER_ICON: Record<RecoveryLever, string> = {
  finish: svgStatusSuccess,
  stalled: svgLock,
  assign: svgFlag,
  rebalance: svgTimeline,
  trim: svgHourglass,
}

const BORDER = '1px solid var(--stratakit-color-border-neutral-muted)'

type PanelProps = {
  recovery: SprintRecovery
  actions: SprintRecoveryActions
  forecast: ReadySprintForecast
  sprint: IterationInfo
  /** Which items were in the sprint at its start, for how much was added after planning. */
  scope?: SprintScopeState
  /** True when the forecast follows the quick filter or the member filter, which the suggestions don't. */
  forecastFiltered: boolean
  /** Highlights cards on the board. */
  onReveal: (itemIds: readonly number[]) => void
  onClose: () => void
}

type Step =
  | { lever: 'finish' | 'stalled' | 'assign' | 'rebalance' | 'trim'; key: string; render: (ctx: IdeaContext) => ReactNode }

function points(efforts: Iterable<number | null>): number {
  let total = 0
  for (const effort of efforts) total += effort ?? 0
  return total
}

/**
 * The panel beside the board that lists what could get an at-risk sprint back on track. It only suggests: nothing is
 * written until a person confirms it, and every change to a work item can be undone.
 */
export function SprintRecoveryPanel({ recovery, actions, forecast, sprint, scope, forecastFiltered, onReveal, onClose }: PanelProps) {
  const { plan } = recovery
  const { ideas, nextSprint } = actions
  const [openLever, setOpenLever] = useState<RecoveryLever | null | undefined>(undefined)
  const [trim, setTrim] = useState<ReadonlySet<number>>(new Set())
  const [dialog, setDialog] = useState<RecoveryDialog | null>(null)
  const [walk, setWalk] = useState<number | null>(null)
  const [showSnoozed, setShowSnoozed] = useState(false)

  const finish = parseDateOnly(sprint.finishDate)
  const recheck = plan.tooEarly && finish ? getTrimRecheckDate(finish) : null
  const progress = getSprintProgress(sprint.startDate, sprint.finishDate)
  const ctx = useMemo<IdeaContext>(
    () => ({ recovery, actions, onReveal, onOpenDialog: setDialog, daysLeft: plan.daysLeft }),
    [actions, onReveal, plan.daysLeft, recovery],
  )

  const share = forecast.projected.total > 0 ? forecast.projected.complete / forecast.projected.total : 0
  const atRisk = share < AT_RISK_PROJECTED_SHARE
  const openItems = [...recovery.items.values()]
  const notStarted = openItems.filter((item) => item.status === 'New')
  const blocked = openItems.filter((item) => item.status === 'Blocked')
  const added = scope?.status === 'ready' ? openItems.filter((item) => !scope.startItemIds.has(item.id)) : []

  const visibleTrimIds = useMemo(() => new Set(ideas.trim.map((idea) => idea.itemId)), [ideas.trim])
  const selectedTrim = useMemo(() => new Set([...trim].filter((id) => visibleTrimIds.has(id))), [trim, visibleTrimIds])
  const trimEffort = points([...selectedTrim].map((id) => recovery.cards.get(id)?.effort ?? null))
  const shareWithTrim = selectedTrim.size > 0 ? projectShareWithout(forecast, trimEffort) : null

  const restingByLever = (lever: RecoveryLever) => actions.snoozes.resting.filter(({ key }) => key.startsWith(`${lever}:`)).length
  const handledFor = (lever: RecoveryLever) => actions.handled.filter((change) => change.lever === lever)
  const noFitFor = (lever: 'assign' | 'rebalance') => ideas.noFit.filter((idea) => idea.lever === lever)
  const trimUsable = !plan.tooEarly && nextSprint !== null

  const subFor = (lever: RecoveryLever): string => {
    const resting = restingByLever(lever)
    const snoozed = resting > 0 ? ` · ${resting} snoozed` : ''
    switch (lever) {
      case 'finish':
        return (ideas.finish.length > 0 ? `${plural(ideas.finish.length, 'pull request')} to move along` : 'No pull requests to move') + snoozed
      case 'stalled': {
        const blockedCount = ideas.stalled.filter((idea) => idea.kind === 'blocked').length
        const quietCount = ideas.stalled.length - blockedCount
        return (ideas.stalled.length > 0 ? `${blockedCount} blocked · ${quietCount} stalled` : 'Nothing blocked or stalled for long') + snoozed
      }
      case 'assign': {
        const noFit = noFitFor('assign').length
        return (ideas.assign.length + noFit > 0 ? `${ideas.assign.length} ready to hand out${noFit > 0 ? ` · ${noFit} won’t fit` : ''}` : 'Nothing waiting for an owner') + snoozed
      }
      case 'rebalance': {
        const noFit = noFitFor('rebalance').length
        return (ideas.rebalance.length + noFit > 0 ? `${plural(ideas.rebalance.length + noFit, 'item')} could move off a full plate` : 'No one has a full plate') + snoozed
      }
      case 'trim': {
        if (recheck) return `Too early · look again around ${formatSprintDate(recheck)}`
        if (ideas.trim.length > 0 && nextSprint) {
          const pts = points(ideas.trim.map((idea) => recovery.cards.get(idea.itemId)?.effort ?? null))
          return `${plural(ideas.trim.length, 'item')} · ${pts} pts could move to ${nextSprint.name}${snoozed}`
        }
        return (handledFor('trim').length > 0 ? 'All handled' : 'Nothing needs to move') + snoozed
      }
    }
  }

  const hasContent = (lever: RecoveryLever): boolean => {
    if (lever === 'trim') {
      return recheck !== null || ideas.trim.length > 0 || handledFor('trim').length > 0 || restingByLever('trim') > 0
    }
    const visible = lever === 'assign' || lever === 'rebalance' ? ideas[lever].length + noFitFor(lever).length : ideas[lever].length
    return visible > 0 || handledFor(lever).length > 0 || restingByLever(lever) > 0
  }
  const firstWithContent = plan.order.find(hasContent) ?? null
  const open = openLever === undefined ? firstWithContent : openLever

  const showNoFit = (idea: (typeof ideas.noFit)[number]) => (
    <NoFitRow
      key={idea.key}
      idea={idea}
      ctx={ctx}
      recheck={recheck}
      onConsiderTrim={(itemId) => {
        setOpenLever('trim')
        setWalk(null)
        if (visibleTrimIds.has(itemId)) setTrim(new Set([...selectedTrim, itemId]))
      }}
    />
  )

  const leverBody = (lever: RecoveryLever): ReactNode => {
    const handled = handledFor(lever).map((change) => <HandledLine key={change.id} change={change} actions={actions} />)
    const visibleCount = lever === 'trim' ? ideas.trim.length : lever === 'assign' || lever === 'rebalance' ? ideas[lever].length + noFitFor(lever).length : ideas[lever].length
    const empty = lever !== 'trim' && visibleCount === 0 && handled.length === 0
    return (
      <>
        {lever === 'finish' ? ideas.finish.map((idea) => <FinishIdeaRow key={idea.key} idea={idea} ctx={ctx} />) : null}
        {lever === 'stalled' ? ideas.stalled.map((idea) => <StalledIdeaRow key={idea.key} idea={idea} ctx={ctx} />) : null}
        {lever === 'assign' ? <AssignIntro recovery={recovery} /> : null}
        {lever === 'rebalance' ? <IntroLine>Only items that haven’t started move. Nobody loses work they’ve begun.</IntroLine> : null}
        {lever === 'assign' || lever === 'rebalance' ? ideas[lever].map((idea) => <PlacementRow key={idea.key} idea={idea} ctx={ctx} />) : null}
        {lever === 'assign' || lever === 'rebalance' ? noFitFor(lever).map(showNoFit) : null}
        {lever === 'trim' ? <TrimList ctx={ctx} forecast={forecast} ideas={ideas.trim} selected={selectedTrim} onSelectedChange={setTrim} recheck={recheck} /> : null}
        {handled}
        {empty ? <AllHandledLine /> : null}
      </>
    )
  }

  const steps = useMemo<Step[]>(() => {
    const list: Step[] = []
    for (const lever of plan.order) {
      if (lever === 'finish') ideas.finish.forEach((idea) => list.push({ lever, key: idea.key, render: (c) => <FinishIdeaRow idea={idea} ctx={c} /> }))
      if (lever === 'stalled') ideas.stalled.forEach((idea) => list.push({ lever, key: idea.key, render: (c) => <StalledIdeaRow idea={idea} ctx={c} /> }))
      if (lever === 'assign' || lever === 'rebalance') {
        ideas[lever].forEach((idea) => list.push({ lever, key: idea.key, render: (c) => <PlacementRow idea={idea} ctx={c} /> }))
        ideas.noFit.filter((idea) => idea.lever === lever).forEach((idea) => list.push({
          lever,
          key: idea.key,
          render: (c) => (
            <NoFitRow
              idea={idea}
              ctx={c}
              recheck={recheck}
              onConsiderTrim={(itemId) => {
                setOpenLever('trim')
                setWalk(null)
                if (visibleTrimIds.has(itemId)) setTrim((previous) => new Set([...previous, itemId]))
              }}
            />
          ),
        }))
      }
      if (lever === 'trim' && trimUsable) ideas.trim.forEach((idea) => list.push({ lever, key: idea.key, render: (c) => <TrimRow idea={idea} ctx={c} selected={selectedTrim} onSelectedChange={setTrim} /> }))
    }
    return list
  }, [ideas, plan.order, recheck, selectedTrim, trimUsable, visibleTrimIds])

  const titleText = atRisk ? `Get ${sprint.name} back on track` : `${sprint.name} is back on track`
  const meterLabel = `Projected to finish ${formatShare(share)} of the sprint scope${shareWithTrim !== null ? `. With the selected items moved: ${formatShare(shareWithTrim)}` : ''}.`
  const dayText = progress.status === 'active' ? `Day ${progress.day} of ${progress.totalDays} · ` : ''

  const metricRow = (label: ReactNode, iconHref: string, itemIds: readonly number[]) => itemIds.length === 0 ? null : (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, typography: 'body-sm' }}>
      <Icon href={iconHref} />
      <Box sx={{ flex: 1 }}>{label}</Box>
      <LinkButton onClick={() => onReveal(itemIds)}>Show on board</LinkButton>
    </Box>
  )
  const effortOf = (ids: readonly { effort: number | null }[]) => points(ids.map((item) => item.effort))

  return (
    <Box
      component="aside"
      aria-labelledby="sprint-recovery-title"
      sx={{ width: 440, maxWidth: '45vw', flexShrink: 0, display: 'flex', flexDirection: 'column', minHeight: 0, borderLeft: BORDER, bgcolor: 'background.paper' }}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, p: 2, borderBottom: BORDER }}>
        <Icon href={atRisk ? svgFlag : svgStatusSuccess} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography id="sprint-recovery-title" variant="body-md" render={<h2 />} sx={{ m: 0, fontWeight: 700 }}>{titleText}</Typography>
          <Typography variant="caption-md" color="text.secondary">{dayText}{plural(plan.daysLeft, 'day')} left · Suggestions only</Typography>
        </Box>
        {walk === null && steps.length > 0 ? (
          <Button size="small" variant="outlined" startIcon={<Icon href={svgPlay} />} onClick={() => setWalk(0)}>Walk through</Button>
        ) : null}
        <IconButton label="Close recovery panel" onClick={onClose}><Icon href={svgDismiss} /></IconButton>
      </Box>

      <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        <PanelSection icon={svgTimeline} heading="Where it stands">
          <Box
            role="img"
            aria-label={meterLabel}
            sx={{ position: 'relative', height: 8, borderRadius: 999, bgcolor: 'var(--stratakit-color-border-neutral-muted)', mb: 4 }}
          >
            <Box sx={{ position: 'absolute', inset: '0 auto 0 0', width: `${Math.min(share, 1) * 100}%`, borderRadius: 999, bgcolor: share >= ON_TRACK_PROJECTED_SHARE ? 'var(--stratakit-color-icon-positive-base)' : 'var(--stratakit-color-icon-accent-base)' }} />
            {shareWithTrim !== null && shareWithTrim > share ? (
              <Box sx={{ position: 'absolute', top: 0, bottom: 0, left: `${share * 100}%`, width: `${(Math.min(shareWithTrim, 1) - share) * 100}%`, bgcolor: 'var(--stratakit-color-icon-positive-base)', opacity: 0.45 }} />
            ) : null}
            {[AT_RISK_PROJECTED_SHARE, ON_TRACK_PROJECTED_SHARE].map((tick) => (
              <Box key={tick} aria-hidden sx={{ position: 'absolute', top: -2, bottom: -2, left: `${tick * 100}%`, width: 2, bgcolor: 'var(--stratakit-color-border-neutral-base)' }}>
                <Typography component="span" variant="caption-sm" color="text.secondary" sx={{ position: 'absolute', top: 14, left: '50%', transform: 'translateX(-50%)', whiteSpace: 'nowrap' }}>
                  {Math.round(tick * 100)}%{tick === ON_TRACK_PROJECTED_SHARE ? ' · on track' : ''}
                </Typography>
              </Box>
            ))}
          </Box>
          <Typography variant="body-sm">
            {shareWithTrim !== null ? (
              <>
                Moving <b>{plural(selectedTrim.size, 'item')}</b> ({trimEffort} pts) lifts it to <b>{formatShare(shareWithTrim)}</b>
                {shareWithTrim >= ON_TRACK_PROJECTED_SHARE ? ' · on track' : shareWithTrim < AT_RISK_PROJECTED_SHARE ? ' · still at risk' : ' · no longer at risk'}.
              </>
            ) : (
              <>Projected to finish <b>{formatShare(share)}</b> of scope. Handing out work doesn’t move this number. Only moving scope does.</>
            )}
          </Typography>
          {forecastFiltered ? <Typography variant="caption-md" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>The forecast follows the Development filters; the suggestions look at the whole sprint.</Typography> : null}
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mt: 1 }}>
            {metricRow(<><b>{effortOf(notStarted)} pts</b> not started · {plural(notStarted.length, 'item')}</>, svgHourglass, notStarted.map((item) => item.id))}
            {metricRow(<><b>{effortOf(blocked)} pts</b> blocked · {plural(blocked.length, 'item')}</>, svgLock, blocked.map((item) => item.id))}
            {metricRow(<><b>{effortOf(added)} pts</b> added after planning</>, svgAdd, added.map((item) => item.id))}
          </Box>
        </PanelSection>

        {walk !== null ? (
          <WalkThrough
            steps={steps}
            index={walk}
            ctx={ctx}
            snoozedCount={actions.snoozes.resting.length}
            onIndexChange={setWalk}
            onEnd={() => setWalk(null)}
          />
        ) : (
          <>
            {plan.order.map((lever) => (
              <LeverSection
                key={lever}
                heading={LEVER_TITLE[lever]}
                iconHref={LEVER_ICON[lever]}
                sub={subFor(lever)}
                expandable={hasContent(lever)}
                open={open === lever}
                onToggle={() => setOpenLever(open === lever ? null : lever)}
              >
                {leverBody(lever)}
              </LeverSection>
            ))}
            <PanelSection icon={svgInfo} heading="Also worth considering">
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                <Consideration iconHref={svgHourglass} heading="Hold new intake.">
                  {added.length > 0 ? `${effortOf(added)} pts were added after planning.` : 'Nothing added yet.'} Anything new goes to {nextSprint?.name ?? 'the next sprint'} unless it’s urgent.
                </Consideration>
                <Consideration iconHref={svgGitBranch} heading="Split a big item.">Finish a first slice now and move the rest. Works for the largest items.</Consideration>
                <Consideration iconHref={svgInspection} heading="Route Review to testers.">Items in Review wait on people. Ask QA to pick them up first.</Consideration>
              </Box>
            </PanelSection>
          </>
        )}

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 2, borderTop: BORDER }}>
          <Box sx={{ display: 'flex', gap: 1, typography: 'caption-md', color: 'text.secondary' }}>
            <Icon href={svgCalendar} />
            <span>Days off come from the Azure DevOps sprint capacity. Everyone is assumed to have the same capacity.</span>
          </Box>
          <SnoozedList actions={actions} recovery={recovery} show={showSnoozed} onToggle={() => setShowSnoozed((value) => !value)} />
        </Box>
      </Box>

      {selectedTrim.size > 0 && shareWithTrim !== null && nextSprint ? (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 1.5, borderTop: BORDER, bgcolor: 'background.paper' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body-sm" sx={{ fontWeight: 700 }}>{plural(selectedTrim.size, 'item')} · {trimEffort} pts → {nextSprint.name}</Typography>
            <Typography variant="caption-md" color="text.secondary">Forecast {formatShare(share)} → {formatShare(shareWithTrim)}</Typography>
          </Box>
          <Button size="small" variant="outlined" onClick={() => setTrim(new Set())}>Clear</Button>
          <Button size="small" variant="contained" onClick={() => setDialog({ kind: 'move', itemIds: [...selectedTrim], lever: 'trim' })}>Review &amp; move…</Button>
        </Box>
      ) : null}

      {dialog?.kind === 'mention' ? <MentionDialog dialog={dialog} actions={actions} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'complete' ? <CompleteDialog dialog={dialog} actions={actions} onClose={() => setDialog(null)} /> : null}
      {dialog?.kind === 'move' ? (
        <MoveDialog
          dialog={dialog}
          recovery={recovery}
          actions={actions}
          forecast={forecast}
          sprintName={sprint.name}
          onClose={() => setDialog(null)}
          onMoved={() => setTrim(new Set())}
        />
      ) : null}
    </Box>
  )
}

function PanelSection({ icon, heading, children }: { icon: string; heading: string; children: ReactNode }) {
  return (
    <Box component="section" sx={{ p: 2, borderBottom: BORDER }}>
      <Typography variant="body-sm" render={<h3 />} sx={{ display: 'flex', alignItems: 'center', gap: 0.75, m: 0, mb: 1.25, fontWeight: 700 }}>
        <Icon href={icon} />{heading}
      </Typography>
      {children}
    </Box>
  )
}

function Consideration({ iconHref, heading, children }: { iconHref: string; heading: string; children: ReactNode }) {
  return (
    <Box sx={{ display: 'flex', gap: 1, typography: 'body-sm' }}>
      <Icon href={iconHref} />
      <span><b>{heading}</b> {children}</span>
    </Box>
  )
}

function LeverSection({ heading, iconHref, sub, expandable, open, onToggle, children }: {
  heading: string
  iconHref: string
  sub: string
  expandable: boolean
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const head = (
    <>
      <Icon href={iconHref} />
      <Box sx={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
        <Typography variant="body-sm" sx={{ fontWeight: 700, display: 'block' }}>{heading}</Typography>
        <Typography variant="caption-md" color="text.secondary" sx={{ display: 'block' }}>{sub}</Typography>
      </Box>
      {expandable ? <Icon href={svgChevronDown} style={{ transform: open ? 'rotate(180deg)' : undefined }} /> : null}
    </>
  )
  return (
    <Box component="section" sx={{ borderBottom: BORDER }}>
      {expandable ? (
        <ButtonBase
          nativeButton
          aria-expanded={open}
          onClick={onToggle}
          sx={{ display: 'flex', alignItems: 'center', gap: 1, width: '100%', p: 2, justifyContent: 'flex-start' }}
        >
          {head}
        </ButtonBase>
      ) : (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 2, opacity: 0.7 }}>{head}</Box>
      )}
      {expandable && open ? <Box>{children}</Box> : null}
    </Box>
  )
}

function WalkThrough({ steps, index, ctx, snoozedCount, onIndexChange, onEnd }: {
  steps: readonly Step[]
  index: number
  ctx: IdeaContext
  snoozedCount: number
  onIndexChange: (index: number) => void
  onEnd: () => void
}) {
  if (steps.length === 0) {
    return (
      <Box component="section" sx={{ display: 'flex', flexDirection: 'column', gap: 1, p: 2 }}>
        <Typography variant="body-sm" sx={{ fontWeight: 700 }}>That’s every suggestion</Typography>
        <Typography variant="body-sm" color="text.secondary">
          Nothing else needs a decision right now. Snoozed items come back on their own{snoozedCount > 0 ? ` (${snoozedCount} waiting)` : ''}.
        </Typography>
        <Box><Button size="small" variant="outlined" onClick={onEnd}>Back to the list</Button></Box>
      </Box>
    )
  }
  const current = Math.min(index, steps.length - 1)
  const step = steps[current]
  return (
    <Box component="section" aria-label={`Suggestion ${current + 1} of ${steps.length}`}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 1.25 }}>
        <Icon href={LEVER_ICON[step.lever]} />
        <Typography variant="body-sm" sx={{ fontWeight: 700, flex: 1 }}>Suggestion {current + 1} of {steps.length}</Typography>
        <Typography variant="caption-md" color="text.secondary">{WALK_TITLE[step.lever]}</Typography>
      </Box>
      <Box key={step.key}>{step.render(ctx)}</Box>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 2, borderTop: BORDER }}>
        <Button size="small" variant="outlined" disabled={current === 0} onClick={() => onIndexChange(current - 1)}>Previous</Button>
        <Button size="small" variant="contained" onClick={() => (current === steps.length - 1 ? onEnd() : onIndexChange(current + 1))}>
          {current === steps.length - 1 ? 'Finish' : 'Next'}
        </Button>
        <Box sx={{ flex: 1 }} />
        <LinkButton onClick={onEnd}>Back to the list</LinkButton>
      </Box>
    </Box>
  )
}

function SnoozedList({ actions, recovery, show, onToggle }: {
  actions: SprintRecoveryActions
  recovery: SprintRecovery
  show: boolean
  onToggle: () => void
}) {
  const { resting, bringBack } = actions.snoozes
  if (resting.length === 0) return <Typography variant="caption-md" color="text.secondary">Nothing snoozed</Typography>
  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, typography: 'caption-md', color: 'text.secondary' }}>
        <span>{resting.length} snoozed</span>
        <LinkButton aria-expanded={show} onClick={onToggle}>{show ? 'Hide' : 'Show'}</LinkButton>
      </Box>
      {show ? resting.map(({ key, record }) => {
        const card = recovery.cards.get(Number(key.slice(key.indexOf(':') + 1)))
        const back = parseDateOnly(record.until)
        return (
          <Box key={key} sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
            {card ? <ItemLine card={card} /> : <Typography variant="body-sm">{key}</Typography>}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, typography: 'caption-md', color: 'text.secondary' }}>
              <span>{record.note ? `${record.note} · ` : ''}Back {back ? formatSprintDate(back) : record.until}</span>
              <LinkButton onClick={() => bringBack(key)}>Bring back</LinkButton>
            </Box>
          </Box>
        )
      }) : null}
    </>
  )
}
