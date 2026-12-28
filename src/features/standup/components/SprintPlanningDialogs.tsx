import { useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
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
import { Icon } from '@stratakit/mui'
import svgWindowPopout from '@stratakit/icons/window-popout.svg'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { TeamIterationOption, TeamMember, WorkItemSummary } from '../../../ado/types'
import { workItemUrlFor } from '../../../ado/workItemPatch'
import type { TeamProfile } from '../../../appSettings'
import { toErrorMessage } from '../hooks/queryErrors'
import type { UndoableWrite } from '../hooks/useWorkItemEditor'
import { rankBacklogBugs, type RankedBacklogBug } from '../utils/backlogValue'
import { commitBugsToSprint } from '../utils/sprintCommitmentWrites'
import { HEAD_START_HISTORY_LIMIT, MIN_HEAD_START_SAMPLES, meanDeliveryError, type HeadStart } from '../utils/sprintHeadStart'
import {
  PLANNING_HISTORY_LIMIT,
  getCommitmentShare,
  getFillCandidates,
  getSprintPattern,
  suggestCommitmentFill,
  type BaselineSummary,
  type FillOwner,
  type FillStatus,
  type MemberLookup,
  type PlanningSprint,
  type SprintPlan,
} from '../utils/sprintPlanning'
import { readStringSelectValue } from '../utils/selectValues'
import { getShortcutAction } from '../utils/workItemEditing'
import { visuallyHiddenSx } from './developmentCardDisplay'
import { HEAD_START_STAGE_LABELS, describeCommitmentGap, describeHeadStart, formatPointCount, formatPoints, formatShare, memberKey, plural } from './sprintPlanningDisplay'
import { EditableFieldButton } from './WorkItemActions'
import { WorkItemTypeIcon } from './WorkItemCardParts'
import { useWorkItemEditing, type FieldChoices } from './workItemEditingContext'
import { PersonLabel } from './WorkItemFields'
import { stickyHeadCellSx } from './workItemTableDisplay'

function ItemLink({ team, id, label, url }: { team: Pick<TeamProfile, 'orgName' | 'projectName'>; id: number; label: string; url?: string }) {
  return (
    <Link href={url || workItemUrlFor(team, id)} target="_blank" rel="noopener noreferrer">
      {label}
      <Box component="span" sx={{ display: 'inline-flex', verticalAlign: 'text-bottom', ml: 0.5 }}><Icon href={svgWindowPopout} alt="" /></Box>
      <Box component="span" sx={visuallyHiddenSx}> (opens in a new tab)</Box>
    </Link>
  )
}

const stepHeadingSx = { m: 0, mt: 1, fontWeight: 600 } as const
const explanationTableSx = {
  '& th, & td': { whiteSpace: 'normal', overflowWrap: 'anywhere', px: { xs: 0.5, sm: 1.5 } },
} as const

const stackedTableSx = {
  display: 'block',
  '& thead': { display: 'none' },
  '& tbody, & tr, & th': { display: 'block' },
  '& tr': { mb: 1.5, border: 1, borderColor: 'divider', borderRadius: 1 },
  '& td': { display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 1, border: 0, overflowWrap: 'anywhere' },
  '& td::before': { content: 'attr(data-label)', color: 'text.secondary', whiteSpace: 'nowrap' },
  '& td [data-edit-field]': { mx: 0, minInlineSize: 24 },
} as const

function HeadStartExplanation({ headStart }: { headStart: HeadStart }) {
  const { freshShare, stages, advantage, usual, checks } = headStart
  const checking = headStart.reason === 'loading'
  const before = meanDeliveryError(checks, 'forecast')
  const after = meanDeliveryError(checks, 'adjusted')
  return (
    <>
      <Typography variant="body-lg" render={<h3 />} sx={stepHeadingSx}>Head start</Typography>
      <Typography variant="body-md" role="status">
        {plural(headStart.byItem.size, 'item is', 'items are')} already underway ({formatPointCount(headStart.effort)}). {describeHeadStart(headStart)}
        {' '}This changes neither the original estimates nor expected delivery.
      </Typography>
      <Typography variant="body-sm" color="text.secondary">
        Head start checks up to {HEAD_START_HISTORY_LIMIT} finished sprints.
        {!checking ? ` ${plural(headStart.sprintCount, 'sprint')} had complete work history and days off.` : ''}
        {' '}We need at least {MIN_HEAD_START_SAMPLES} kickoffs with estimates for unstarted work and as many for each stage we compare.
      </Typography>
      {!checking && freshShare !== null ? (
        <>
          <Typography variant="body-sm" color="text.secondary">
            Of the points that were unstarted at kickoff, the team finished {formatShare(freshShare, 1)} by the next kickoff.
            We multiply each stage&apos;s scheduled points by how much its completion rate exceeds that baseline.
            This isn&apos;t a measure of how far along each item is.
          </Typography>
          <Table size="small" aria-label="Head start by kickoff stage" sx={{ ...explanationTableSx, '@container (max-width: 540px)': stackedTableSx }}>
            <TableHead>
              <TableRow>
                <TableCell scope="col">Stage</TableCell>
                <TableCell scope="col" align="right">Scheduled now</TableCell>
                <TableCell scope="col" align="right">Past kickoffs</TableCell>
                <TableCell scope="col" align="right">Past completion</TableCell>
                <TableCell scope="col" align="right">Forecast comparisons</TableCell>
                <TableCell scope="col" align="right">Advantage</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {stages.map((row) => (
                <TableRow key={row.stage}>
                  <TableCell component="th" scope="row">{HEAD_START_STAGE_LABELS[row.stage]}</TableCell>
                  <TableCell data-label="Scheduled now" align="right">{formatPoints(row.effort)} pts</TableCell>
                  <TableCell data-label="Past kickoffs" align="right">{row.kickoffs}</TableCell>
                  <TableCell data-label="Past completion" align="right">{row.share === null ? '—' : formatShare(row.share, 1)}</TableCell>
                  <TableCell data-label="Forecast comparisons" align="right">{row.comparisons}</TableCell>
                  <TableCell data-label="Advantage" align="right">
                    {row.reason === 'not-better' ? 'No improvement' : row.advantage === null ? 'Not verified' : `${formatPoints(row.advantage)} pts`}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {advantage > 0 && headStart.reason !== 'availability' ? (
            <Typography variant="body-sm">
              Estimated advantage: <b>{formatPointCount(advantage)}</b>. Expected delivery already includes the usual <b>{formatPointCount(usual)}</b>,
              based on the share of past delivery associated with early starts. Only the difference can free up room.
            </Typography>
          ) : null}
        </>
      ) : null}
      <Typography variant="body-sm" color="text.secondary">
        Each past forecast uses the team&apos;s pace over up to {PLANNING_HISTORY_LIMIT} preceding sprints.
        We compare later sprints where more work than usual in a stage would have changed the prediction.
        We only free up room if the team forecast improved on average across at least {MIN_HEAD_START_SAMPLES} such comparisons for that stage.
        {!checking && before !== null && after !== null
          ? ` Across ${plural(checks.length, 'comparison')}, the average miss was ${formatPointCount(before)} without the adjustment and ${formatPointCount(after)} with it.` : ''}
      </Typography>
    </>
  )
}

function CarryOverExplanation({ plan }: { plan: SprintPlan }) {
  const { carryOver } = plan
  if (!carryOver) return null
  if (carryOver.status === 'unavailable') return <Typography>Carry-over not included. {carryOver.reason}</Typography>
  const { checks, calibrated, from, raw, tentative, projectedPercent } = carryOver
  return (
    <>
      {plan.headStart ? <Typography variant="body-lg" render={<h3 />} sx={stepHeadingSx}>Projected carry-over</Typography> : null}
      <Typography variant="body-md">
        At its current pace, {from} is projected to finish {projectedPercent}% of its effort, leaving {formatPoints(raw)} points open.
        {tentative ? ' Less than half the sprint has elapsed, so this estimate is tentative.' : ''}
        {' '}The reserve estimates points carried in, not hours of development left. Nothing is moved or assigned.
        Work already moved here counts only as scheduled.
      </Typography>
      <Typography variant="body-sm" color="text.secondary">
        {calibrated
          ? 'Adjusting for past carry-over by stage reduced the average error, so we use that adjustment.'
          : checks.length < 3
            ? 'We use the current pace until at least two past forecasts can be checked against earlier sprints.'
            : 'Adjusting by stage did not reduce the average error, so we use the current pace.'}
        {' '}The bars spread the reserve across open work by effort{calibrated ? ' and stage' : ''}, not by individual throughput.
      </Typography>
      {checks.length ? (
        <>
          <Box sx={{ overflowX: 'auto' }}>
            <Table size="small" aria-label="Carry-over forecasts compared with actual points" sx={explanationTableSx}>
              <TableHead>
                <TableRow>
                  <TableCell scope="col">Sprint</TableCell>
                  <TableCell scope="col" align="right">Pace</TableCell>
                  <TableCell scope="col" align="right">Adjusted</TableCell>
                  <TableCell scope="col" align="right">Carried in</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {checks.map((check) => (
                  <TableRow key={check.path}>
                    <TableCell component="th" scope="row">{check.name}</TableCell>
                    <TableCell align="right">{formatPoints(check.raw)}</TableCell>
                    <TableCell align="right">{check.adjusted === null ? '—' : formatPoints(check.adjusted)}</TableCell>
                    <TableCell align="right">{formatPoints(check.actual)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
          <Typography variant="body-sm" color="text.secondary">
            Each row replays the same point in a past sprint. Only older sprints inform its adjustment for not started, development, review and testing.
            Carried in counts that day&apos;s open points still open in the next sprint at kickoff. Weekend QA finishes don&apos;t count.
          </Typography>
        </>
      ) : null}
    </>
  )
}

/** Walks through how the recommended commitment is worked out, at team level only. */
export function CommitmentExplanationDialog({ plan, summary, target, unforecast, failedSprints, onClose }: {
  plan: SprintPlan
  summary: BaselineSummary
  target: PlanningSprint
  /** Developers left out of the forecast because they have no recent history. */
  unforecast: readonly TeamMember[]
  failedSprints: readonly string[]
  onClose: () => void
}) {
  const count = summary.sprints.length
  const stretched = summary.sprints.filter((signal) => getSprintPattern(signal, summary) === 'stretched').length
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md">
      <DialogTitle>Why this recommendation?</DialogTitle>
      <DialogContent sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 1.5, containerType: 'inline-size' }}>
        {plan.headStart || plan.carryOver?.status === 'ready' ? (
          <>
            <Typography variant="body-lg" render={<h3 />} sx={stepHeadingSx}>
              {plan.headStart ? 'Room for new work' : 'Commitment with projected carry-over'}
            </Typography>
            <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5, typography: 'body-md' }}>
              {plan.headStart?.credit ? (
                <div>{formatPoints(plan.load)} scheduled − {formatPoints(plan.headStart.credit)} head start = <b>{formatPoints(plan.remaining)} estimated remaining</b></div>
              ) : null}
              {plan.goal} recommended − {formatPoints(plan.remaining)} {plan.headStart?.credit ? 'remaining' : 'scheduled'}
              {plan.carryOver?.status === 'ready' ? ` − ${formatPoints(plan.reserve)} projected carry-over` : ''}
              {' '}= <b>{describeCommitmentGap(plan.gap)}</b>
            </Box>
          </>
        ) : null}
        {plan.headStart ? <HeadStartExplanation headStart={plan.headStart} /> : null}
        <CarryOverExplanation plan={plan} />
        <Typography variant="body-lg" render={<h3 />} sx={stepHeadingSx}>1. Forecast what the team will deliver</Typography>
        <Typography variant="body-md">
          For each developer, effort delivered per day worked over the last {plural(count, 'sprint')}, times their working days in {target.name} after
          team and personal days off. The results are added into one team forecast; individual rates aren&apos;t shown anywhere.
          Expected delivery: <b>{formatPoints(plan.capacity)} points</b> across {plural(plan.developerDays, 'developer day')}.
        </Typography>
        <Typography variant="body-sm" color="text.secondary">
          Work is credited to the last developer before it went to testing, even after QA took it over. Carried-over work that QA finished between
          the Friday close-out and Monday counts for the sprint it was planned in.
          {unforecast.length ? ` ${unforecast.map((member) => member.displayName).join(', ')} ${unforecast.length === 1 ? 'has' : 'have'} no recent history, so the forecast leaves them out for now.` : ''}
        </Typography>

        <Typography variant="body-lg" render={<h3 />} sx={stepHeadingSx}>2. Look at how much of the kickoff plan gets done</Typography>
        <Typography variant="body-md">
          {summary.commitmentRate === null
            ? 'None of these sprints had estimated work at kickoff, so there is nothing to measure yet and the commitment uses all of expected delivery.'
            : <>The median share of estimated kickoff work completed by Monday was <b>{formatShare(summary.commitmentRate)}</b>.</>}
          {' '}Work already done at kickoff and work added mid-sprint aren&apos;t part of this measure.
        </Typography>
        {count ? (
          <Table size="small" aria-label="Kickoff plan completed by sprint" sx={explanationTableSx}>
            <TableHead>
              <TableRow>
                <TableCell>Sprint</TableCell>
                <TableCell align="right">Kickoff plan</TableCell>
                <TableCell align="right">Completed by Monday</TableCell>
                <TableCell align="right">Share</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {[...summary.sprints].reverse().map(({ sprint, commitment }) => {
                const share = getCommitmentShare(commitment)
                return (
                  <TableRow key={sprint.path}>
                    <TableCell component="th" scope="row">{sprint.name}</TableCell>
                    <TableCell align="right">
                      {formatPoints(commitment.committed)} pts
                      {commitment.unestimated ? <Typography variant="caption-md" color="text.secondary" component="div">{plural(commitment.unestimated, 'item')} unestimated</Typography> : null}
                    </TableCell>
                    <TableCell align="right">
                      {formatPoints(commitment.completed)} pts
                      {commitment.weekend ? <Typography variant="caption-md" color="text.secondary" component="div">{formatPoints(commitment.weekend)} after close-out</Typography> : null}
                    </TableCell>
                    <TableCell align="right">{share === null ? '—' : formatShare(share)}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        ) : null}
        {failedSprints.length ? (
          <Typography variant="body-sm" color="text.secondary">Left out because they couldn&apos;t be read: {failedSprints.join(', ')}.</Typography>
        ) : null}

        <Typography variant="body-lg" render={<h3 />} sx={stepHeadingSx}>3. Set the commitment and planned buffer</Typography>
        <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5, typography: 'body-md' }}>
          <b>{formatPoints(plan.capacity)}</b> expected delivery × {formatShare(plan.commitmentRate, 1)} kickoff completion = <b>{plan.goal} points</b> recommended kickoff commitment, rounded down
        </Box>
        <Typography variant="body-md">
          The planned buffer is expected delivery minus the recommended commitment: <b>{formatPointCount(plan.flexible)}</b>.
          It allows for work that comes up mid-sprint. Scheduled work above commitment and any carry-over can use some or all of it.
        </Typography>

        <Typography variant="body-lg" render={<h3 />} sx={stepHeadingSx}>4. Compare scope signals</Typography>
        <Typography variant="body-md">
          {summary.addedShare === null ? 'No effort was delivered in these sprints, so there is no added-work share yet.'
            : `Typically ${formatShare(summary.addedShare)} of delivered effort came from work added mid-sprint.`}
          {' '}{stretched} of {plural(count, 'sprint')} had both additions and carry-over above their medians.
          These are prompts for discussion, not adjustments to the commitment.
        </Typography>
        <Typography variant="body-sm" color="text.secondary">
          This is a starting heuristic. Compare it with how sprints actually finish before relying on it.
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}

export function PlanningDevelopersDialog({ sprint, developers, excludedIds, onSave, onClose }: {
  sprint: PlanningSprint
  developers: readonly TeamMember[]
  excludedIds: ReadonlySet<string>
  onSave: (ids: ReadonlySet<string>) => string | null
  onClose: () => void
}) {
  const [excluded, setExcluded] = useState(excludedIds)
  const [error, setError] = useState<string | null>(null)
  const apply = () => {
    const message = onSave(excluded)
    if (message) setError(message)
    else onClose()
  }
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm">
      <DialogTitle>Developers for {sprint.name}</DialogTitle>
      <DialogContent>
        <Typography variant="body-md">
          Include these developers in the forecast and backlog suggestions. Work assigned to anyone you exclude still counts as scheduled and is flagged for reassignment.
        </Typography>
        <Box role="group" aria-label="Included developers" sx={{ display: 'grid', my: 1 }}>
          {developers.map((member) => {
            const id = memberKey(member)
            return (
              <FormControlLabel
                key={id}
                sx={{ m: 0, minHeight: 44, overflowWrap: 'anywhere' }}
                label={member.displayName}
                control={(
                  <Checkbox
                    checked={!excluded.has(id)}
                    onChange={(_event, checked) => {
                      const next = new Set(excluded)
                      if (checked) next.delete(id)
                      else next.add(id)
                      setExcluded(next)
                    }}
                  />
                )}
              />
            )
          })}
        </Box>
        <Typography variant="body-sm" color="text.secondary">
          Saved on this device for this team and sprint only. Team membership, days off and history won&apos;t change.
        </Typography>
        {error ? <Alert role="alert" severity="error">{error}</Alert> : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" onClick={apply}>Save</Button>
      </DialogActions>
    </Dialog>
  )
}

/** Only the team-wide lists show estimates and allow edits, not the individual workload drill-down. */
export function ScheduledWorkDialog({ heading, items, headStart, team, choices, reassignIds, onClose }: {
  heading: string
  items: readonly WorkItemSummary[]
  /** Undefined for other work lists; null when an edit removes the last item from Head start. */
  headStart?: HeadStart | null
  team: Pick<TeamProfile, 'orgName' | 'projectName'>
  choices: FieldChoices | null
  reassignIds: ReadonlySet<number>
  onClose: () => void
}) {
  const editing = useWorkItemEditing()
  const closeButton = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (headStart === null) closeButton.current?.focus()
  }, [headStart])
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth={choices ? 'lg' : 'md'}>
      <DialogTitle>{heading}</DialogTitle>
      {/* Anchor the links' visually hidden labels to this scroller so they don't extend the outer dialog. */}
      <DialogContent sx={{ position: 'relative', containerType: 'inline-size', overscrollBehavior: 'contain' }}>
        {headStart ? (
          <Typography variant="body-md" role="status" sx={{ mb: 1.5 }}>
            {plural(items.length, 'item is', 'items are')} already underway ({formatPointCount(headStart.effort)}). {describeHeadStart(headStart)}
            {' '}The adjustment doesn&apos;t change estimates in Azure DevOps.
          </Typography>
        ) : null}
        {choices && editing && items.length ? (
          <Typography variant="body-sm" color="text.secondary" sx={{ mb: 1.5 }}>
            {editing.editor.lockedReason ?? 'Select an assignee, effort estimate or sprint to change it. Changes save immediately in Azure DevOps.'}
          </Typography>
        ) : null}
        {items.length ? (
          <Table
            size="small"
            stickyHeader
            aria-label={heading}
            sx={{ '@container (max-width: 720px)': stackedTableSx }}
          >
            <TableHead>
              <TableRow>
                <TableCell sx={stickyHeadCellSx}>Work item</TableCell>
                <TableCell sx={stickyHeadCellSx}>State</TableCell>
                {choices ? (
                  <>
                    <TableCell sx={stickyHeadCellSx}>Assigned to</TableCell>
                    <TableCell sx={stickyHeadCellSx} align="right">Effort</TableCell>
                    <TableCell sx={{ ...stickyHeadCellSx, minInlineSize: '9rem' }}>Sprint</TableCell>
                  </>
                ) : null}
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((item) => (
                <TableRow
                  key={item.id}
                  aria-busy={editing?.editor.isBusy(item) || undefined}
                  sx={{ '&[aria-busy="true"]': { opacity: 0.65 } }}
                  onKeyDown={(event) => {
                    const action = getShortcutAction(event)
                    if (action?.kind !== 'field' || event.defaultPrevented) return
                    const button = event.currentTarget.querySelector<HTMLButtonElement>(`[data-edit-field="${action.field}"]`)
                    if (!button) return
                    event.preventDefault()
                    event.stopPropagation()
                    button.click()
                  }}
                >
                  <TableCell component="th" scope="row" sx={{ overflowWrap: 'anywhere' }}>
                    <Typography variant="body-sm" color="text.secondary" component="span" sx={{ mr: 0.75, fontVariantNumeric: 'tabular-nums' }}>
                      {item.workItemIconUrl ? <WorkItemTypeIcon item={item} /> : `${item.workItemType} `}
                      {item.id}
                    </Typography>
                    <ItemLink team={team} id={item.id} label={item.title} url={item.workItemUrl} />
                  </TableCell>
                  <TableCell data-label="State">{item.state ?? '—'}</TableCell>
                  {choices ? (
                    <>
                      <TableCell data-label="Assigned to">
                        <Box>
                          <EditableFieldButton item={item} field="assignedTo" choices={choices}>
                            <PersonLabel person={item.assignedTo} emptyLabel="Unassigned" />
                          </EditableFieldButton>
                          {reassignIds.has(item.id) ? (
                            <Typography component="div" variant="caption-md" sx={{ color: 'var(--stratakit-color-text-attention-base)' }}>
                              Reassign · excluded this sprint
                            </Typography>
                          ) : null}
                        </Box>
                      </TableCell>
                      <TableCell data-label="Effort" align="right">
                        <EditableFieldButton item={item} field="effort">
                          {item.effort === undefined ? 'Not set' : formatPoints(item.effort)}
                        </EditableFieldButton>
                      </TableCell>
                      <TableCell data-label="Sprint" sx={{ overflowWrap: 'anywhere' }}>
                        <EditableFieldButton item={item} field="iterationPath" choices={choices}>
                          {item.sprintName || item.iterationPath?.split('\\').at(-1)}
                        </EditableFieldButton>
                      </TableCell>
                    </>
                  ) : null}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : <Typography role="status">{headStart === null ? 'No estimated work is underway now.' : 'Nothing is scheduled here yet.'}</Typography>}
      </DialogContent>
      <DialogActions>
        <Button ref={closeButton} onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}

const FILL_REASONS: Record<Exclude<FillStatus, 'picked'>, string> = {
  skipped: 'Skipped',
  'too-big': 'Bigger than what’s left',
  'no-fit': 'No one has room for it',
}

type FillEngine = Pick<AdoQueryEngine, 'getBacklogBugs' | 'updateWorkItem' | 'clearBacklogDataCache'>

/**
 * Suggests the most valuable estimated backlog bugs that fit the rest of the recommended commitment and moves the
 * chosen ones into the sprint, assigning them as shown.
 */
export function FillCommitmentDialog({ queryEngine, team, iterations, target, plan, memberFor, onClose, onCommitted }: {
  queryEngine: FillEngine
  team: TeamProfile
  iterations: readonly TeamIterationOption[]
  target: PlanningSprint
  plan: SprintPlan
  memberFor: MemberLookup
  onClose: () => void
  /** Called after at least one bug was moved, so the plan rereads the sprint. */
  onCommitted: () => void
}) {
  const notifyUndoable = useWorkItemEditing()?.editor.notifyUndoable
  const ownerLabelId = useId()
  const [bugs, setBugs] = useState<{ status: 'loading' } | { status: 'ready'; value: RankedBacklogBug[] } | { status: 'error'; message: string }>({ status: 'loading' })
  const [ownerKey, setOwnerKey] = useState('balance')
  const [skipped, setSkipped] = useState<ReadonlySet<number>>(new Set())
  const [saving, setSaving] = useState(false)
  const [partial, setPartial] = useState<{ problems: string[]; confirmation: UndoableWrite | null } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    queryEngine.getBacklogBugs(team, undefined, { forceRefresh: true }).then(
      (value) => { if (!cancelled) setBugs({ status: 'ready', value: getFillCandidates(rankBacklogBugs(value, iterations), target.path) }) },
      (reason: unknown) => { if (!cancelled) setBugs({ status: 'error', message: toErrorMessage(reason, 'The backlog could not be read.') }) },
    )
    return () => { cancelled = true }
  }, [queryEngine, team, iterations, target.path])

  const owners = useMemo(() => plan.rows.filter((row) => row.allowance !== null).map((row) => row.member), [plan.rows])
  const owner: FillOwner = ownerKey === 'balance' ? { kind: 'balance' } : ownerKey === 'keep' ? { kind: 'keep' }
    : owners[Number(ownerKey)] ? { kind: 'member', member: owners[Number(ownerKey)] } : { kind: 'balance' }
  const fill = useMemo(
    () => bugs.status === 'ready' ? suggestCommitmentFill(bugs.value, plan, owner, skipped, memberFor) : null,
    // owner is rebuilt from ownerKey each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bugs, plan, ownerKey, owners, skipped, memberFor],
  )

  const toggle = (id: number, checked: boolean) => setSkipped((current) => {
    const next = new Set(current)
    if (checked) next.delete(id)
    else next.add(id)
    return next
  })

  const commit = async () => {
    if (!fill?.picks.length) return
    setSaving(true)
    setError(null)
    try {
      const outcome = await commitBugsToSprint(queryEngine, team, fill.picks.map(({ bug, owner: pickOwner }) => ({ bug, owner: pickOwner })), target.path)
      const refresh = () => {
        queryEngine.clearBacklogDataCache(team.id)
        onCommitted()
      }
      let confirmation: UndoableWrite | null = null
      if (outcome.committed.length) {
        refresh()
        const count = plural(outcome.committed.length, 'bug')
        confirmation = {
          message: `Added ${count} to ${target.name}.`,
          undo: () => outcome.undo().finally(refresh),
          undoneMessage: `Undid adding ${count} to ${target.name}.`,
        }
      }
      const unsaved = outcome.failed.map(({ id, message }) => message.includes(`#${id}`) ? message : `#${id}: ${message}`)
      if (outcome.skipped.length) unsaved.push(`Not tried because Azure DevOps refused a change: ${outcome.skipped.map((id) => `#${id}`).join(', ')}.`)
      if (!unsaved.length) {
        onClose()
        if (confirmation) notifyUndoable?.(confirmation)
        return
      }
      setPartial({ problems: [`${outcome.committed.length} of ${plural(fill.picks.length, 'bug')} added to ${target.name}.`, ...unsaved], confirmation })
    } catch (reason) {
      setError(toErrorMessage(reason, 'The bugs could not be added.'))
    } finally {
      setSaving(false)
    }
  }

  if (partial) {
    const closeResult = () => {
      onClose()
      if (partial.confirmation) notifyUndoable?.(partial.confirmation)
    }
    return (
      <Dialog open onClose={closeResult} fullWidth maxWidth="sm">
        <DialogTitle>Some bugs couldn&apos;t be added</DialogTitle>
        <DialogContent>
          <Alert severity="warning" role="alert">{partial.problems.map((problem) => <div key={problem}>{problem}</div>)}</Alert>
        </DialogContent>
        <DialogActions><Button onClick={closeResult}>Close</Button></DialogActions>
      </Dialog>
    )
  }

  return (
    <Dialog open onClose={() => !saving && onClose()} fullWidth maxWidth="md">
      <DialogTitle>Fill the {formatPoints(plan.gap)}-point gap from the backlog</DialogTitle>
      <DialogContent sx={{ display: 'grid', gap: 1.5 }}>
        <Typography variant="body-md">
          Estimated bugs from the backlog or ended sprints, in value order.
          {owner.kind === 'keep' ? ' Only the team gap is checked, not individual workloads.' : ' Each suggestion fits both the team gap and the developer’s remaining share.'}
          {owner.kind === 'keep' && plan.excluded.size ? ' Bugs assigned to excluded developers are skipped.' : null}
          {plan.headStart?.credit ? ` Head start reduced the estimated workload by ${formatPointCount(plan.headStart.credit)}.` : null}
          {plan.headStart?.reason === 'loading' ? ' This budget counts early work in full because the Head start check was still running when you opened it.' : null}
          {plan.reserve > 0 ? ` The gap already sets aside ${formatPoints(plan.reserve)} points for projected carry-over.` : null}
          {plan.carryOver?.status === 'unavailable' ? ' Carry-over is not included because the forecast is unavailable.' : null}
        </Typography>
        <FormControl sx={{ mt: 1, maxWidth: 320 }} disabled={saving}>
          <InputLabel id={ownerLabelId}>Assign to</InputLabel>
          <Select labelId={ownerLabelId} label="Assign to" value={ownerKey} onChange={(event) => setOwnerKey(readStringSelectValue(event.target.value))}>
            <MenuItem value="balance">Balance workload</MenuItem>
            <MenuItem value="keep">Keep current assignments</MenuItem>
            {owners.map((member, index) => <MenuItem key={member.id ?? member.displayName} value={String(index)}>{member.displayName}</MenuItem>)}
          </Select>
        </FormControl>
        {bugs.status === 'loading' ? (
          <Box role="status" sx={{ display: 'flex', alignItems: 'center', gap: 1 }}><CircularProgress size={16} aria-hidden="true" />Reading the backlog…</Box>
        ) : bugs.status === 'error' ? (
          <Alert severity="error" role="alert">{bugs.message}</Alert>
        ) : fill && fill.rows.length ? (
          <Box component="ul" aria-label="Suggested bugs" sx={{ m: 0, p: 0, listStyle: 'none', display: 'grid', border: 1, borderColor: 'divider', borderRadius: 1 }}>
            {fill.rows.map(({ bug, effort, status, owner: rowOwner }) => {
              const assignee = rowOwner ?? bug.assignedTo
              const detail = status === 'picked' ? assignee?.displayName ?? assignee?.uniqueName ?? assignee?.id ?? 'Unassigned' : FILL_REASONS[status]
              const checkboxId = `fill-${bug.id}`
              return (
                <Box component="li" key={bug.id} sx={{ display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr) auto', alignItems: 'center', gap: 1, px: 1, py: 0.5, '& + &': { borderTop: 1, borderColor: 'divider' } }}>
                  <Checkbox
                    id={checkboxId}
                    checked={status === 'picked'}
                    disabled={saving || status === 'too-big' || status === 'no-fit'}
                    onChange={(_event, checked) => toggle(bug.id, checked)}
                    slotProps={{ input: { 'aria-describedby': `${checkboxId}-detail` } }}
                  />
                  <Box sx={{ minWidth: 0 }}>
                    <Box component="label" htmlFor={checkboxId} sx={{ display: 'block', cursor: 'pointer' }}>
                      <Typography variant="body-sm" color="text.secondary" component="span" sx={{ mr: 0.25 }}>Bug {bug.id}</Typography>
                      {' '}
                      {bug.title}
                    </Box>
                    <Typography id={`${checkboxId}-detail`} variant="caption-md" color="text.secondary">
                      Backlog rank {bug.rank} · {detail}
                    </Typography>
                  </Box>
                  <Typography variant="body-sm" sx={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>{formatPoints(effort)} pts</Typography>
                </Box>
              )
            })}
          </Box>
        ) : (
          <Typography color="text.secondary">
            {bugs.value.length ? `No estimated backlog bug fits the remaining ${formatPoints(plan.gap)} points${owner.kind === 'keep' ? '' : ' and someone’s share'}.` : 'There are no estimated backlog bugs to suggest.'}
          </Typography>
        )}
        {fill ? (
          <Typography variant="body-md" role="status" sx={{ fontWeight: 600 }}>
            {plural(fill.picks.length, 'bug')} selected · {formatPoints(fill.used)} of {formatPoints(Math.max(0, plan.gap))} points · {formatPoints(fill.left)} left
          </Typography>
        ) : null}
        {fill?.picks.length ? (
          <Alert severity="info">
            This moves the selected bugs to {target.name} in Azure DevOps {owner.kind === 'keep' ? 'without changing assignments' : 'and assigns them as shown'}.
            {' '}Bugs whose sprint, assignee, state or effort has changed will be skipped.
          </Alert>
        ) : null}
        {error ? <Alert severity="error" role="alert">{error}</Alert> : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>Cancel</Button>
        <Button variant="contained" onClick={commit} disabled={saving || !fill?.picks.length}
          startIcon={saving ? <CircularProgress size={14} aria-hidden="true" /> : undefined}>
          Add {plural(fill?.picks.length ?? 0, 'bug')} to {target.name}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
