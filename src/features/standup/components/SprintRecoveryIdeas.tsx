import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Alert, Box, Button, Checkbox, FormControlLabel, Menu, MenuItem, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgArrowRight from '@stratakit/icons/arrow-right.svg'
import svgCheckmark from '@stratakit/icons/checkmark.svg'
import svgChat from '@stratakit/icons/chat.svg'
import svgChevronDown from '@stratakit/icons/chevron-down.svg'
import svgGitBranch from '@stratakit/icons/git-branch.svg'
import svgGitMerge from '@stratakit/icons/git-merge.svg'
import svgInfo from '@stratakit/icons/info.svg'
import svgReschedule from '@stratakit/icons/reschedule.svg'
import svgStatusWarning from '@stratakit/icons/status-warning.svg'
import type { WorkItemSummary } from '../../../ado/types'
import type { HandledChange, SprintRecoveryActions } from '../hooks/useSprintRecoveryActions'
import { toErrorMessage } from '../hooks/queryErrors'
import { AT_RISK_PROJECTED_SHARE, projectShareWithout, type ReadySprintForecast } from '../utils/sprintForecast'
import {
  LOAD_LABEL_TEXT,
  pickTrimToRecover,
  type FinishIdea,
  type NoFitIdea,
  type PlacementIdea,
  type StalledIdea,
  type TrimIdea,
} from '../utils/sprintRecovery'
import type { SprintRecovery } from '../utils/sprintRecoveryInput'
import { pickRecoveryPullRequest } from '../utils/sprintRecoveryPullRequest'
import { addWorkingDays } from '../utils/sprintRecoverySnooze'
import { formatSprintDate } from '../utils/sprintDates'
import { getFirstName, type MentionCandidate } from '../utils/sprintRecoveryMention'
import { AppTooltip } from './AppTooltip'
import type { RecoveryDialog } from './SprintRecoveryDialogs'
import {
  ChipRow,
  ItemLine,
  LinkButton,
  LoadChip,
  RecoveryChip,
} from './SprintRecoveryParts'
import { describeTrimReason, formatShare, getMemberFirstName, plural } from '../utils/sprintRecoveryText'

/** What every idea needs from the panel around it. */
export type IdeaContext = {
  recovery: SprintRecovery
  actions: SprintRecoveryActions
  /** Highlights cards on the board. */
  onReveal: (itemIds: readonly number[]) => void
  onOpenDialog: (dialog: RecoveryDialog) => void
  /** Working days left in the sprint. */
  daysLeft: number
}

const IDEA_SX = {
  display: 'flex',
  flexDirection: 'column',
  gap: 0.75,
  px: 2,
  py: 1.25,
  borderTop: '1px solid var(--stratakit-color-border-neutral-muted)',
} as const

const ACTIONS_SX = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 } as const

function Note({ children }: { children: ReactNode }) {
  return <Typography variant="body-sm" color="text.secondary">{children}</Typography>
}

function Meta({ children }: { children: ReactNode }) {
  return <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.75, typography: 'body-sm' }}>{children}</Box>
}

function Strong({ children }: { children: ReactNode }) {
  return <Box component="strong" sx={{ fontWeight: 600 }}>{children}</Box>
}

/** Runs a task that talks to Azure DevOps, keeping whether it is busy and why it failed. */
function useRun() {
  const [state, setState] = useState<{ busy: boolean; error?: string }>({ busy: false })
  const run = useCallback(async (task: () => Promise<void>) => {
    setState({ busy: true })
    try {
      await task()
      setState({ busy: false })
    } catch (error) {
      setState({ busy: false, error: toErrorMessage(error, 'Something went wrong.') })
    }
  }, [])
  return [state, run] as const
}

type FrameProps = {
  ideaKey: string
  itemId: number
  ctx: IdeaContext
  children?: ReactNode
  /** The idea's own buttons, before "Show on board". */
  buttons?: ReactNode
  error?: string
}

/** The card's line with its Snooze, what the idea says, and its buttons. */
function IdeaFrame({ ideaKey, itemId, ctx, children, buttons, error }: FrameProps) {
  const card = ctx.recovery.cards.get(itemId)
  if (!card) return null
  const { snoozes, progress } = ctx.actions
  const days = snoozes.snoozeDays(ideaKey)
  const back = formatSprintDate(addWorkingDays(new Date(), days))
  const shownError = error ?? progress.get(ideaKey)?.error
  return (
    <Box sx={IDEA_SX}>
      <ItemLine
        card={card}
        trailing={(
          <AppTooltip title={`Hide for ${plural(days, 'working day')}, back ${back}`}>
            <Button size="small" variant="text" aria-label={`Snooze ${card.id}`} onClick={() => snoozes.snooze(ideaKey)}>Snooze</Button>
          </AppTooltip>
        )}
      />
      {children}
      {shownError ? <Alert severity="error">{shownError}</Alert> : null}
      <Box sx={ACTIONS_SX}>
        {buttons}
        <LinkButton onClick={() => ctx.onReveal([card.id])}>Show on board</LinkButton>
      </Box>
    </Box>
  )
}

function ownerFirstName(ctx: IdeaContext, itemId: number): string | null {
  const owner = ctx.recovery.items.get(itemId)?.owner
  return owner ? getMemberFirstName(ctx.recovery, owner) : null
}

/** Who the review request would go to, once the pull request list has been read; undefined while it hasn't. */
function useReviewCandidates(actions: SprintRecoveryActions, itemId: number): MentionCandidate[] | undefined {
  const [found, setFound] = useState<{ itemId: number; candidates: MentionCandidate[] } | null>(null)
  const { reviewCandidates } = actions
  useEffect(() => {
    let cancelled = false
    reviewCandidates(itemId).then(
      (candidates) => { if (!cancelled) setFound({ itemId, candidates }) },
      () => { if (!cancelled) setFound({ itemId, candidates: [] }) },
    )
    return () => { cancelled = true }
  }, [reviewCandidates, itemId])
  return found?.itemId === itemId ? found.candidates : undefined
}

type FinishRowProps = { idea: FinishIdea; ctx: IdeaContext }

/** "Alex’s pull request", or "The pull request" when the item has no owner on the board. */
function whosePullRequest(ctx: IdeaContext, itemId: number): string {
  const first = ownerFirstName(ctx, itemId)
  return first ? `${first}’s pull request` : 'The pull request'
}

export function FinishIdeaRow({ idea, ctx }: FinishRowProps) {
  if (idea.kind === 'complete') return <CompleteIdeaRow idea={idea} ctx={ctx} />
  if (idea.kind === 'review') return <ReviewIdeaRow idea={idea} ctx={ctx} />
  return <FailingIdeaRow idea={idea} ctx={ctx} />
}

function CompleteIdeaRow({ idea, ctx }: FinishRowProps) {
  const card = ctx.recovery.cards.get(idea.itemId)
  const [{ busy, error }, run] = useRun()
  // Completing is left to a pull request's author, as on the Pull requests page; anyone else is sent to Azure DevOps.
  const [openElsewhere, setOpenElsewhere] = useState<string | null>(null)
  if (!card) return null

  const complete = () => run(async () => {
    const { pr, url, canComplete } = await ctx.actions.openPullRequest(idea.itemId, 'complete')
    if (canComplete) {
      setOpenElsewhere(null)
      ctx.onOpenDialog({ kind: 'complete', ideaKey: idea.key, itemId: idea.itemId, pr })
    } else {
      setOpenElsewhere(url)
    }
  })
  return (
    <IdeaFrame
      ideaKey={idea.key}
      itemId={idea.itemId}
      ctx={ctx}
      error={error}
      buttons={openElsewhere === null ? (
        <Button size="small" variant="contained" disabled={busy} startIcon={<Icon href={svgGitMerge} />} onClick={complete}>Complete PR</Button>
      ) : (
        <Button size="small" variant="outlined" component="a" href={openElsewhere} target="_blank" rel="noreferrer" startIcon={<Icon href={svgGitBranch} />}>Open PR</Button>
      )}
    >
      <Meta><span><Strong>{whosePullRequest(ctx, idea.itemId)}</Strong> is approved</span></Meta>
      {openElsewhere === null
        ? <Note>{typeof card.effort === 'number' && card.effort > 0 ? `Completing it moves ${card.effort} pts to Done.` : 'Completing it moves this item to Done.'}</Note>
        : <Note>Only its author can complete it from here, as on the Pull requests page.</Note>}
    </IdeaFrame>
  )
}

function ReviewIdeaRow({ idea, ctx }: FinishRowProps) {
  const { actions } = ctx
  const [{ busy, error }, run] = useRun()
  const candidates = useReviewCandidates(actions, idea.itemId)
  const top = candidates?.find((candidate) => !candidate.outToday)
  const noMatchingReviewer = candidates?.length === 0
  const noAvailableReviewer = candidates !== undefined && candidates.length > 0 && !top

  const mention = () => run(async () => {
    const { pr } = await actions.openPullRequest(idea.itemId, 'review')
    const fresh = actions.candidatesFor(idea.itemId, pr)
    const initial = fresh.find((candidate) => !candidate.outToday)
    if (!initial) {
      throw new Error(fresh.length > 0
        ? 'Everyone who hasn’t voted is out today. Worth raising at standup.'
        : 'No reviewer who hasn’t voted could be matched to the team board. Worth raising at standup.')
    }
    ctx.onOpenDialog({ kind: 'mention', ideaKey: idea.key, itemId: idea.itemId, pr, candidates: fresh, initialId: initial.id })
  })
  return (
    <IdeaFrame
      ideaKey={idea.key}
      itemId={idea.itemId}
      ctx={ctx}
      error={error}
      buttons={top ? (
        <Button size="small" variant="contained" disabled={busy} startIcon={<Icon href={svgChat} />} onClick={mention}>
          Mention {getFirstName(top.name)}…
        </Button>
      ) : undefined}
    >
      <Meta><span><Strong>{whosePullRequest(ctx, idea.itemId)}</Strong> is waiting on a review</span></Meta>
      {candidates === undefined ? <Note>Checking who hasn’t voted yet…</Note> : null}
      {top ? (
        <Meta>
          <Icon href={svgArrowRight} />
          <Strong>{getFirstName(top.name)}</Strong>
          <ChipRow>
            {top.label ? <LoadChip label={top.label} /> : null}
            <RecoveryChip>Hasn’t voted</RecoveryChip>
          </ChipRow>
        </Meta>
      ) : null}
      {noAvailableReviewer ? <Note>Everyone who hasn’t voted is out today. Worth raising at standup.</Note> : null}
      {noMatchingReviewer ? <Note>No reviewer who hasn’t voted could be matched to the team board. Worth raising at standup.</Note> : null}
    </IdeaFrame>
  )
}

function FailingIdeaRow({ idea, ctx }: FinishRowProps) {
  const card = ctx.recovery.cards.get(idea.itemId)
  const url = card ? pickRecoveryPullRequest(card, 'failing')?.url : undefined
  return (
    <IdeaFrame
      ideaKey={idea.key}
      itemId={idea.itemId}
      ctx={ctx}
      buttons={url ? (
        <Button size="small" variant="outlined" component="a" href={url} target="_blank" rel="noreferrer" startIcon={<Icon href={svgGitBranch} />}>Open PR</Button>
      ) : undefined}
    >
      <Meta><span>Checks are failing on <Strong>{whosePullRequest(ctx, idea.itemId)}</Strong></span></Meta>
    </IdeaFrame>
  )
}

export function StalledIdeaRow({ idea, ctx }: { idea: StalledIdea; ctx: IdeaContext }) {
  const next = ctx.actions.nextSprint
  if (idea.kind === 'quiet') {
    return (
      <IdeaFrame ideaKey={idea.key} itemId={idea.itemId} ctx={ctx}>
        <Meta><span><Strong>No activity for {plural(idea.idleWorkingDays, 'working day')}</Strong> on an Active item</span></Meta>
        <Note>Worth raising at standup.</Note>
      </IdeaFrame>
    )
  }
  return (
    <IdeaFrame
      ideaKey={idea.key}
      itemId={idea.itemId}
      ctx={ctx}
      buttons={next ? (
        <Button
          size="small"
          variant="contained"
          startIcon={<Icon href={svgReschedule} />}
          onClick={() => ctx.onOpenDialog({ kind: 'move', itemIds: [idea.itemId], lever: 'stalled' })}
        >
          Move to {next.name}…
        </Button>
      ) : undefined}
    >
      <Meta><span><Strong>Blocked {plural(idea.idleWorkingDays, 'working day')}.</Strong></span></Meta>
      <Note>
        {plural(ctx.daysLeft, 'working day')} left in the sprint.
        {next ? ` If it won’t clear soon, ${next.name} is the better home.` : ' The team has no next sprint to move it to.'}
      </Note>
    </IdeaFrame>
  )
}

export function PlacementRow({ idea, ctx }: { idea: PlacementIdea; ctx: IdeaContext }) {
  const { recovery, actions } = ctx
  const card = recovery.cards.get(idea.itemId)
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  if (!card) return null
  const moves = idea.lever === 'rebalance'
  const busy = actions.progress.get(idea.key)?.busy === true
  const first = (key: string) => getMemberFirstName(recovery, key)
  const others = idea.candidates.filter((candidate) => candidate.memberKey !== idea.to)

  return (
    <IdeaFrame
      ideaKey={idea.key}
      itemId={idea.itemId}
      ctx={ctx}
      buttons={(
        <>
          <Button size="small" variant="contained" disabled={busy} onClick={() => actions.assign(idea, idea.to)}>
            {moves ? 'Move' : 'Assign'} to {first(idea.to)}
          </Button>
          {others.length > 0 ? (
            <>
              <Button
                size="small"
                variant="outlined"
                disabled={busy}
                aria-haspopup="menu"
                aria-expanded={menuAnchor ? true : undefined}
                endIcon={<Icon href={svgChevronDown} />}
                onClick={(event) => setMenuAnchor(event.currentTarget)}
              >
                Other options
              </Button>
              <Menu anchorEl={menuAnchor} open={menuAnchor !== null} onClose={() => setMenuAnchor(null)}>
                {others.map((candidate) => (
                  <MenuItem
                    key={candidate.memberKey}
                    dense
                    disabled={candidate.outToday}
                    onClick={() => {
                      setMenuAnchor(null)
                      void actions.assign(idea, candidate.memberKey)
                    }}
                  >
                    {first(candidate.memberKey)}
                    {' · '}
                    {candidate.outToday ? 'out today' : candidate.fits ? 'fits' : 'wouldn’t fit'}
                    {candidate.label && !candidate.outToday ? ` · ${LOAD_LABEL_TEXT[candidate.label].toLowerCase()}` : ''}
                  </MenuItem>
                ))}
              </Menu>
            </>
          ) : null}
        </>
      )}
    >
      <Meta>
        {moves && idea.from ? <Strong>{first(idea.from)}</Strong> : <span>Unassigned</span>}
        <Icon href={svgArrowRight} />
        <Strong>{first(idea.to)}</Strong>
        {card.priority === 1 ? <RecoveryChip tone="attention">P1</RecoveryChip> : null}
      </Meta>
      <ChipRow>
        {idea.reasons.map((reason) => reason === 'fits'
          ? <RecoveryChip key={reason} tone="positive" iconHref={svgCheckmark}>Fits</RecoveryChip>
          : <LoadChip key={reason} label={reason} />)}
      </ChipRow>
      {moves && idea.from ? <Note>Not started. {first(idea.from)} has a full plate.</Note> : null}
    </IdeaFrame>
  )
}

export function NoFitRow({ idea, ctx, recheck, onConsiderTrim }: {
  idea: NoFitIdea
  ctx: IdeaContext
  /** When trimming starts to make sense, while it's still too early for it. */
  recheck: Date | null
  onConsiderTrim: (itemId: number) => void
}) {
  return (
    <IdeaFrame
      ideaKey={idea.key}
      itemId={idea.itemId}
      ctx={ctx}
      buttons={recheck ? undefined : (
        <Button size="small" variant="outlined" endIcon={<Icon href={svgArrowRight} />} onClick={() => onConsiderTrim(idea.itemId)}>Consider trimming</Button>
      )}
    >
      <Meta>
        <RecoveryChip tone="attention" iconHref={svgStatusWarning}>Won’t fit</RecoveryChip>
        <span>Taking it would push anyone past an even share of what’s left.</span>
      </Meta>
      {recheck ? <Note>Too early to trim. Look again around {formatSprintDate(recheck)}.</Note> : null}
    </IdeaFrame>
  )
}

function sumEffort(cards: ReadonlyMap<number, WorkItemSummary>, itemIds: Iterable<number>): number {
  let total = 0
  for (const id of itemIds) total += cards.get(id)?.effort ?? 0
  return total
}

/** How much unassigned work is waiting, and how much of it fits someone's load. */
export function AssignIntro({ recovery }: { recovery: SprintRecovery }) {
  const fitting = new Set(recovery.plan.assign.map((idea) => idea.itemId))
  const fit = recovery.pool.filter((item) => fitting.has(item.id))
  const noFit = recovery.pool.filter((item) => !fitting.has(item.id))
  const points = (items: readonly { effort: number | null }[]) => items.reduce((sum, item) => sum + (item.effort ?? 0), 0)
  const total = points(recovery.pool)
  if (recovery.pool.length === 0) return null
  return (
    <Box sx={{ ...IDEA_SX, borderTop: 'none', gap: 0.5 }}>
      <Typography variant="body-sm"><Strong>{total} pts</Strong> waiting for an owner</Typography>
      <Box
        role="img"
        aria-label={`${points(fit)} pts fit someone’s load, ${points(noFit)} pts do not`}
        sx={{ display: 'flex', height: 6, borderRadius: 999, overflow: 'hidden', bgcolor: 'var(--stratakit-color-border-neutral-muted)' }}
      >
        {total > 0 ? <Box sx={{ width: `${(points(fit) / total) * 100}%`, bgcolor: 'var(--stratakit-color-icon-positive-base)' }} /> : null}
        {total > 0 ? <Box sx={{ width: `${(points(noFit) / total) * 100}%`, bgcolor: 'var(--stratakit-color-icon-attention-base)' }} /> : null}
      </Box>
      <Typography variant="caption-md" color="text.secondary">
        {plural(fit.length, 'item')} fit{fit.length === 1 ? 's' : ''} someone’s load · {points(fit)} pts
        {noFit.length > 0 ? ` · ${plural(noFit.length, 'item')} won’t fit · ${points(noFit)} pts` : ''}
      </Typography>
    </Box>
  )
}

export function IntroLine({ children }: { children: ReactNode }) {
  return (
    <Box sx={{ ...IDEA_SX, borderTop: 'none', flexDirection: 'row', alignItems: 'flex-start', gap: 1 }}>
      <Icon href={svgInfo} />
      <Typography variant="body-sm" sx={{ flex: 1 }}>{children}</Typography>
    </Box>
  )
}

type TrimListProps = {
  ctx: IdeaContext
  forecast: ReadySprintForecast
  ideas: readonly TrimIdea[]
  selected: ReadonlySet<number>
  onSelectedChange: (next: ReadonlySet<number>) => void
  /** When trimming starts to make sense, while it's still too early for it. */
  recheck: Date | null
}

/** The trim candidates as tickable rows, with a pick of the fewest that leave At risk. */
export function TrimList({ ctx, forecast, ideas, selected, onSelectedChange, recheck }: TrimListProps) {
  const { recovery, actions } = ctx
  const next = actions.nextSprint
  if (recheck) {
    return (
      <IntroLine>
        With {plural(ctx.daysLeft, 'day')} left it’s too early to give anything up. Look again around <Strong>{formatSprintDate(recheck)}</Strong>.
      </IntroLine>
    )
  }
  if (!next) {
    return <IntroLine>The team has no next sprint to move work to.</IntroLine>
  }
  if (ideas.length === 0) return null

  const share = (itemIds: readonly number[]) => projectShareWithout(forecast, sumEffort(recovery.cards, itemIds))
  const pick = pickTrimToRecover(ideas, share)
  const all = share(ideas.map((idea) => idea.itemId))
  const picked = pick.itemIds.length === selected.size && pick.itemIds.every((id) => selected.has(id))

  return (
    <>
      <Box sx={{ ...IDEA_SX, borderTop: 'none', flexDirection: 'row', alignItems: 'flex-start', gap: 1 }}>
        <Icon href={svgInfo} />
        <Typography variant="body-sm" sx={{ flex: 1 }}>
          Tick what you’d move to {next.name}.
          {pick.itemIds.length > 0 ? ` The first ${pick.itemIds.length} ${pick.enough ? 'are enough to leave At risk' : 'are the most that can help'}.` : ''}
          {' '}Nothing changes until you confirm.
        </Typography>
        {pick.itemIds.length > 0 ? (
          <LinkButton onClick={() => onSelectedChange(picked ? new Set() : new Set(pick.itemIds))}>
            {picked ? 'Clear' : `Select suggested (${pick.itemIds.length})`}
          </LinkButton>
        ) : null}
      </Box>
      {all < AT_RISK_PROJECTED_SHARE ? (
        <Box sx={{ ...IDEA_SX, borderTop: 'none', flexDirection: 'row', alignItems: 'flex-start', gap: 1 }}>
          <Icon href={svgStatusWarning} />
          <Typography variant="body-sm" sx={{ flex: 1 }}>
            Even all of these only reach <Strong>{formatShare(all)}</Strong>. A bigger cut or a split item may be needed.
          </Typography>
        </Box>
      ) : null}
      {ideas.map((idea) => (
        <TrimRow key={idea.key} idea={idea} ctx={ctx} selected={selected} onSelectedChange={onSelectedChange} />
      ))}
    </>
  )
}

/** One trim candidate with a tick, for the list and for the walk through. */
export function TrimRow({ idea, ctx, selected, onSelectedChange }: {
  idea: TrimIdea
  ctx: IdeaContext
  selected: ReadonlySet<number>
  onSelectedChange: (next: ReadonlySet<number>) => void
}) {
  const { recovery } = ctx
  const card = recovery.cards.get(idea.itemId)
  if (!card) return null
  const owner = recovery.items.get(idea.itemId)?.owner
  return (
    <Box sx={{ ...IDEA_SX, py: 0.5 }}>
      <FormControlLabel
        sx={{ alignItems: 'flex-start', m: 0 }}
        control={(
          <Checkbox
            checked={selected.has(idea.itemId)}
            onChange={(event) => {
              const nextSelected = new Set(selected)
              if (event.target.checked) nextSelected.add(idea.itemId)
              else nextSelected.delete(idea.itemId)
              onSelectedChange(nextSelected)
            }}
          />
        )}
        label={(
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, minWidth: 0 }}>
            <ItemLine card={card} />
            <Typography variant="caption-md" color="text.secondary">
              {owner ? getMemberFirstName(recovery, owner) : 'Unassigned'} · {describeTrimReason(idea.reason)}
            </Typography>
          </Box>
        )}
      />
    </Box>
  )
}

/** A line for something done from the panel, with Undo while it can still be taken back. */
export function HandledLine({ change, actions }: { change: HandledChange; actions: SprintRecoveryActions }) {
  const undoing = change.status === 'undoing'
  return (
    <Box sx={IDEA_SX}>
      {change.cards.length === 1 ? <ItemLine card={change.cards[0]} /> : null}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, typography: 'body-sm' }}>
        <Icon href={svgCheckmark} style={{ color: 'var(--stratakit-color-icon-positive-base)' }} />
        <span>{change.text}</span>
        {change.canUndo ? <LinkButton disabled={undoing} onClick={() => actions.undo(change.id)}>{undoing ? 'Undoing…' : 'Undo'}</LinkButton> : null}
      </Box>
      {change.undoError ? <Alert severity="error">{change.undoError}</Alert> : null}
    </Box>
  )
}

export function AllHandledLine() {
  return (
    <Box sx={{ ...IDEA_SX, flexDirection: 'row', alignItems: 'center', gap: 0.75, typography: 'body-sm' }}>
      <Icon href={svgCheckmark} style={{ color: 'var(--stratakit-color-icon-positive-base)' }} />
      All handled
    </Box>
  )
}
