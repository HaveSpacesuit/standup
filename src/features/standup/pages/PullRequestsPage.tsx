import { memo, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  Alert,
  Badge,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Link,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import { keyframes } from '@mui/material/styles'
import { Icon } from '@stratakit/mui'
import svgCloudSync from '@stratakit/icons/cloud-sync.svg'
import svgGitMerge from '@stratakit/icons/git-merge.svg'
import svgHourglass from '@stratakit/icons/hourglass.svg'
import svgInspection from '@stratakit/icons/inspection.svg'
import svgPlay from '@stratakit/icons/play.svg'
import svgRefresh from '@stratakit/icons/refresh.svg'
import svgSend from '@stratakit/icons/send.svg'
import svgUser from '@stratakit/icons/user.svg'
import svgUsers from '@stratakit/icons/users.svg'
import type { TeamProfile } from '../../../appSettings'
import type { AdoQueryEngine, PullRequestCompletion, TeamPullRequest, TeamPullRequestInboxResult } from '../../../ado/queryEngine'
import { replaceTeamPullRequest } from '../../../ado/teamPullRequestInboxApi'
import { workItemUrlFor } from '../../../ado/workItemPatch'
import type { AutoRefreshOptions } from '../utils/autoRefresh'
import { AppTooltip } from '../components/AppTooltip'
import { AttentionBar } from '../components/AttentionBar'
import { CompletePullRequestDialog, type CompletePr, type LoadMergeStrategies } from '../components/CompletePullRequestDialog'
import { TeamToolbarControls } from '../components/TeamToolbarControls'
import { PageToolbar } from '../components/PageToolbar'
import { SyncStatus } from '../components/SyncStatus'
import { StableTableBody } from '../components/StableTableBody'
import { PullRequestProgressStrip } from '../components/PullRequestProgressStrip'
import { PullRequestQueueSnapshot } from '../components/PullRequestQueueSnapshot'
import { PullRequestsLoadingState } from '../components/PullRequestsLoadingState'
import { QuickFilterField } from '../components/QuickFilterField'
import { PersonLabel } from '../components/WorkItemFields'
import { CardItemLabel, WorkItemTypeIcon } from '../components/WorkItemCardParts'
import { TipLines } from '../components/TipLines'
import { dimmedRowsSx, stickyHeadCellSx } from '../components/workItemTableDisplay'
import {
  getPullRequestActivityLine,
  getPullRequestChecksLine,
  getPullRequestGateProgress,
  getPullRequestTableStep,
  type QueueableCheck,
} from '../components/pullRequestTableDisplay'
import {
  getPullRequestsForView,
  hasAttentionFacet,
  hasFailingReviewCheck,
  PULL_REQUEST_VIEW_FACETS,
  PULL_REQUEST_VIEWS,
  type PullRequestAttentionFacet,
  type PullRequestView,
} from '../utils/teamPullRequestViews'
import { loadPullRequestAttentionFacet, savePullRequestAttentionFacet } from '../utils/pullRequestAttentionPreferences'
import {
  addPullRequestReviewWait,
  applyPullRequestReviewWaits,
  loadPullRequestReviewWaits,
  prunePullRequestReviewWaits,
  removePullRequestReviewWait,
  savePullRequestReviewWaits,
} from '../utils/pullRequestReviewWaits'
import { filterPullRequests, formatPullRequestCount, UNKNOWN_AUTHOR_LABEL } from '../utils/pullRequestFilter'
import { useActiveAppView } from '../hooks/useAppNavigation'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { useRememberedView } from '../hooks/useRememberedView'
import {
  formatShortAge,
  getApprovalSummary,
  getToneColor,
  TERTIARY_TEXT_COLOR,
  visuallyHiddenSx,
} from '../components/developmentCardDisplay'

type PullRequestsPageProps = {
  patConfigured: boolean
  autoRefresh: AutoRefreshOptions
  queryEngine: AdoQueryEngine | null
  teamOptions: TeamProfile[]
  selectedTeamId: string
  onTeamChange: (teamId: string) => void
  teamManagementUrl: string
  rememberLastView: boolean
  quickFilterInputRef: RefObject<HTMLInputElement | null>
}

const FACETS = [
  { key: 'validation', label: 'Validation', tone: 'critical', description: 'Required checks are failing or expired.' },
  { key: 'stale', label: 'Open 14+ days', tone: 'attention', description: 'The pull request has been open for at least 14 days.' },
  { key: 'no-reviewers', label: 'No reviewers', tone: 'attention', description: 'No reviewers are currently assigned. Drafts are excluded.' },
  {
    key: 'first-review',
    label: 'Waiting for first review',
    tone: 'attention',
    description: 'No reviewer has voted yet and required checks are passing (an expired pass counts). Drafts are excluded.',
  },
  {
    key: 'ready-for-you',
    label: 'Ready for your review',
    tone: 'info',
    description: 'You\'re a reviewer who hasn\'t approved and required checks pass (an expired pass counts; open comments don\'t block). '
      + 'After your open threads, a Wait for author/Reject vote, or Wait for more updates, it takes a push, an author comment, or a '
      + 'reply in your threads to make it ready again; waiting on failing checks also ends when they pass.',
  },
] as const

const VIEW_OPTIONS: Record<PullRequestView, { label: string; icon: string }> = {
  team: { label: 'Team PRs', icon: svgUsers },
  'my-pull-requests': { label: 'My PRs', icon: svgUser },
  'ready-for-me': { label: 'To review', icon: svgInspection },
}

type QueueOutcome = {
  queued: QueueableCheck[]
  failed: Array<{ check: QueueableCheck; message: string }>
}

type QueueValidation = (pr: TeamPullRequest, checks: readonly QueueableCheck[]) => Promise<QueueOutcome>
type PublishDraft = (pr: TeamPullRequest) => Promise<void>
type ChangeReviewWait = (pr: TeamPullRequest, waiting: boolean) => void
type ReloadPullRequest = (pr: TeamPullRequest) => Promise<void>

const subLineSx = { display: 'block', mt: 0.25, color: 'text.secondary', fontVariantNumeric: 'tabular-nums' } as const

const rowSpinnerTurn = keyframes`
  to { transform: rotate(360deg); }
`

// The theme stops spinners outright under reduced motion; this one is the row's only sign it is updating, so keep a
// slow turn. MUI still holds the arc's length still.
const rowSpinnerSx = {
  flex: 'none',
  '@media (prefers-reduced-motion: reduce)': {
    animation: `${rowSpinnerTurn} 6s linear infinite`,
  },
} as const

/** Identifies a row: PR IDs can repeat across repositories. */
function rowKey(pr: Pick<TeamPullRequest, 'id' | 'repositoryId'>): string {
  return `${pr.repositoryId}:${pr.id}`
}

// Pressed, it keeps StrataKit's active ghost-button look: accent icon on an accent glow.
const reviewWaitToggleSx = {
  flex: 'none',
  ml: 'auto',
  my: -0.5,
  '&[aria-pressed="true"]': { backgroundColor: 'var(--stratakit-color-bg-glow-on-surface-accent-pressed)' },
  // StrataKit's forced-colors button rule sits in a later layer than sx, which only a layered !important beats.
  '@media (forced-colors: active)': {
    '&[aria-pressed="true"]': { forcedColorAdjust: 'none', color: 'SelectedItemText !important', backgroundColor: 'SelectedItem !important' },
  },
} as const

// Row actions show on hover or focus, while active, and always without hover.
const revealRowActions = {
  '& .review-wait-toggle, & .pr-reload': { opacity: 0, transition: 'opacity 120ms' },
  '& tr:hover .review-wait-toggle, & tr:focus-within .review-wait-toggle, & .review-wait-toggle[aria-pressed="true"], & tr:hover .pr-reload, & tr:focus-within .pr-reload, & tr[aria-busy="true"] .pr-reload': { opacity: 1 },
  '@media (hover: none)': { '& .review-wait-toggle, & .pr-reload': { opacity: 1 } },
} as const

/** Author, Open for, Completion gates, and Next step: each keeps its minimum until the table is wide enough for its share. */
const FIXED_COLUMNS = [
  { minWidth: 168, share: 0.12 },
  { minWidth: 160, share: 0.1 },
  { minWidth: 180, share: 0.13 },
  { minWidth: 272, share: 0.22 },
] as const

// Chromium treats max(168px, 12%) as auto on a fixed-layout column, and CSS leaves a column's min-width undefined,
// so a container query switches each column from its minimum to its share at the width where the two are equal.
function columnWidthSx({ minWidth, share }: { minWidth: number; share: number }) {
  // The table sits inside its outlined container's 1px border.
  const switchWidth = Math.ceil(minWidth / share) + 2
  return { width: minWidth, [`@container pr-content (min-width: ${switchWidth}px)`]: { width: `${share * 100}%` } }
}

function quoteNames(checks: readonly QueueableCheck[]): string {
  return checks.map((check) => `“${check.name}”`).join(', ')
}

function openedAt(pr: TeamPullRequest): number {
  const time = pr.createdAt ? Date.parse(pr.createdAt) : Number.NaN
  return Number.isNaN(time) ? Number.POSITIVE_INFINITY : time
}

function PullRequestCell({ pr, orgName, projectName, reloading, reloadError, onReload }: {
  pr: TeamPullRequest
  orgName: string
  projectName: string
  reloading: boolean
  reloadError: string | null
  onReload: () => void
}) {
  return (
    <TableCell component="th" scope="row" sx={{ fontWeight: 400 }}>
      <IconButton
        size="small"
        className="pr-reload"
        label={`Reload PR ${pr.id} from Azure DevOps`}
        aria-busy={reloading || undefined}
        disabled={reloading}
        onClick={onReload}
        sx={{ float: 'inline-end', ml: 0.75, my: -0.5 }}
      >
        <Icon href={svgRefresh} />
      </IconButton>
      <Link href={pr.url} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
        {pr.title}
      </Link>
      {pr.isDraft ? <>{' '}<Badge variant="inline" type="outlined" size="small" max={Infinity} badgeContent="Draft" data-pr-draft="" /></> : null}
      <Typography component="div" variant="body-sm" data-pr-metadata="" sx={{ ...subLineSx, overflowWrap: 'anywhere' }}>
        {`PR ${pr.id} · ${pr.repositoryName}${pr.targetBranch ? ` → ${pr.targetBranch}` : ''}`}
        {pr.workItemsUnavailable ? ' · Work items unavailable' : null}
      </Typography>
      {pr.linkedWorkItems.length > 0 ? (
        <Box data-linked-work-items="" sx={{ mt: 0.25, minWidth: 0 }}>
          {pr.linkedWorkItems.map((item) => (
            <AppTooltip key={item.id} title={<span aria-hidden="true">{`#${item.id}${item.title ? ` ${item.title}` : ''}`}</span>} describeChild>
              <Box
                component="a" href={workItemUrlFor({ orgName, projectName }, item.id)} target="_blank" rel="noopener noreferrer"
                sx={{
                  display: 'block', width: '100%', minWidth: 0, maxWidth: '100%',
                  overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
                  color: 'text.primary', textDecoration: 'none', '&:hover': { textDecoration: 'underline' },
                }}
              >
                <CardItemLabel id={item.id} text={item.title} icon={item.workItemIconUrl
                  ? <WorkItemTypeIcon item={item} />
                  : `${item.workItemType ?? 'Work item'} `} />
              </Box>
            </AppTooltip>
          ))}
        </Box>
      ) : null}
      {reloadError ? <Alert severity="error" role="alert" sx={{ mt: 1 }}>{reloadError}</Alert> : null}
    </TableCell>
  )
}

/** Time open, warning-colored once stale, over the newest push, vote, comment, or publish. */
function AgeCell({ pr }: { pr: TeamPullRequest }) {
  const age = formatShortAge(pr.createdAt)
  const activity = getPullRequestActivityLine(pr)
  const activityLine = (
    <Typography
      component="span"
      variant="body-sm"
      data-pr-activity=""
      sx={{ ...subLineSx, ...(activity.muted ? { color: TERTIARY_TEXT_COLOR } : {}) }}
    >
      <Box component="span" sx={visuallyHiddenSx}>Latest activity: </Box>
      {activity.at ? <time dateTime={activity.at}>{activity.text}</time> : activity.text}
      {activity.detail ? <Box component="span" sx={visuallyHiddenSx}>{`. ${activity.detail}`}</Box> : null}
    </Typography>
  )

  return (
    <TableCell>
      {age && pr.createdAt ? (
        <Box
          component="span"
          sx={{ display: 'block', fontWeight: 600, fontVariantNumeric: 'tabular-nums', color: hasAttentionFacet(pr, 'stale') ? 'warning.main' : undefined }}
        >
          {age === 'now' ? '<1h' : age}
        </Box>
      ) : (
        <Typography component="span" variant="body-sm" sx={{ display: 'block', color: 'text.secondary' }}>Age unknown</Typography>
      )}
      {activity.detail ? (
        <AppTooltip title={<span aria-hidden="true">{activity.detail}</span>} describeChild>{activityLine}</AppTooltip>
      ) : activityLine}
    </TableCell>
  )
}

/** The Development card's progress strip and approvals, over one line about the required checks. */
function GatesCell({ pr }: { pr: TeamPullRequest }) {
  const approvals = getApprovalSummary(pr.summary)
  const checks = getPullRequestChecksLine(pr)
  const checksText = (
    <Typography
      component="span"
      variant="body-sm"
      tabIndex={checks.details.length ? 0 : undefined}
      sx={{
        ...subLineSx,
        display: 'inline-block',
        color: checks.tone === 'neutral' ? 'text.secondary' : getToneColor(checks.tone),
        fontWeight: checks.tone === 'neutral' ? 400 : 600,
      }}
    >
      {checks.text}
    </Typography>
  )

  return (
    <TableCell>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, minHeight: 20 }}>
        <PullRequestProgressStrip pullRequest={pr.summary} progress={getPullRequestGateProgress(pr)} />
        {/* Hidden from screen readers: the strip's label already reads the approvals. */}
        <Typography
          component="span"
          variant="body-sm"
          aria-hidden="true"
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.5,
            whiteSpace: 'nowrap',
            fontVariantNumeric: 'tabular-nums',
            fontWeight: approvals.tone === 'neutral' ? 400 : 600,
            color: approvals.tone === 'neutral' ? TERTIARY_TEXT_COLOR : getToneColor(approvals.tone),
          }}
        >
          {approvals.showUsersIcon ? <Icon href={svgUsers} /> : null}
          {approvals.text}
        </Typography>
      </Box>
      {checks.details.length ? (
        <AppTooltip title={<TipLines lines={checks.details} />} describeChild>{checksText}</AppTooltip>
      ) : checksText}
    </TableCell>
  )
}

/**
 * What has to happen next and who does it, with buttons to publish a draft, queue expired required validations, complete,
 * or wait for more updates on a PR the user is reviewing.
 */
function NextStepCell({ pr, currentUserId, reloading, onQueue, onPublish, onLoadMergeStrategies, onComplete, onReviewWait }: {
  pr: TeamPullRequest
  currentUserId?: string
  reloading: boolean
  onQueue: QueueValidation
  onPublish: PublishDraft
  onLoadMergeStrategies: LoadMergeStrategies
  onComplete: CompletePr
  onReviewWait: ChangeReviewWait
}) {
  const step = getPullRequestTableStep(pr, currentUserId)
  const [queuedIds, setQueuedIds] = useState<readonly string[]>([])
  const [dialogChecks, setDialogChecks] = useState<QueueableCheck[] | null>(null)
  const [queueing, setQueueing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [publishDialogOpen, setPublishDialogOpen] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [publishError, setPublishError] = useState<string | null>(null)
  // The row keeps showing the draft until its reload after publishing lands.
  const [published, setPublished] = useState(false)
  const [completeDialogOpen, setCompleteDialogOpen] = useState(false)
  // A completed PR leaves the list when its row reloads, but a queued completion stays active while Azure DevOps merges it.
  const [completion, setCompletion] = useState<PullRequestCompletion | null>(null)
  // A queued check can still read as expired until Azure DevOps re-evaluates it; don't offer it twice.
  const queueable = step.queueChecks.filter((check) => !queuedIds.includes(check.evaluationId))
  const queued = step.queueChecks.length > queueable.length
  const canPublish = pr.isDraft && !published
  const showPublished = pr.isDraft && published
  const canComplete = Boolean(step.canComplete) && !completion
  const emphasized = step.tone !== 'neutral'
  const stepTextSx = { minWidth: 0, overflowWrap: 'anywhere' } as const
  const queueLabel = queueable.length === 1 ? 'Queue validation' : `Queue ${queueable.length} validations`
  // Line a button's icon up with the step text when the button starts the line.
  const leadingButtonSx = { ml: -1.5 } as const
  const waiting = step.reviewWait === 'waiting'
  const closeDialog = () => {
    setDialogChecks(null)
    setError(null)
  }

  const closePublishDialog = () => {
    setPublishDialogOpen(false)
    setPublishError(null)
  }

  const confirmPublish = async () => {
    setPublishing(true)
    setPublishError(null)
    try {
      await onPublish(pr)
      setPublished(true)
      setPublishDialogOpen(false)
    } catch (reason) {
      setPublishError(reason instanceof Error ? reason.message : 'Unable to publish the draft.')
    } finally {
      setPublishing(false)
    }
  }

  const confirmQueue = async () => {
    if (!dialogChecks) return
    setQueueing(true)
    setError(null)
    try {
      const outcome = await onQueue(pr, dialogChecks)
      setQueuedIds((ids) => [...ids, ...outcome.queued.map((check) => check.evaluationId)])
      if (outcome.failed.length) {
        setDialogChecks(outcome.failed.map((failure) => failure.check))
        setError(outcome.failed.map((failure) => `${failure.check.name}: ${failure.message}`).join(' '))
      } else {
        setDialogChecks(null)
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to queue validation.')
    } finally {
      setQueueing(false)
    }
  }

  return (
    <TableCell>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 1,
          color: emphasized ? getToneColor(step.tone) : 'text.primary',
          fontWeight: emphasized ? 600 : 400,
        }}
      >
        <Box component="span" sx={{ display: 'inline-flex', flex: '0 0 auto', mt: '2px' }}>
          {reloading
            ? <CircularProgress size={16} aria-label={`Updating PR ${pr.id}`} sx={rowSpinnerSx} />
            : <Icon href={step.iconHref} />}
        </Box>
        {step.tooltip && step.tooltip !== step.text ? (
          <AppTooltip title={step.tooltip} describeChild>
            <Box component="span" tabIndex={0} sx={stepTextSx}>{step.text}</Box>
          </AppTooltip>
        ) : <Box component="span" sx={stepTextSx}>{step.text}</Box>}
        {step.reviewWait ? (
          <AppTooltip
            title={waiting
              ? 'Stop waiting for more updates'
              : hasFailingReviewCheck(pr)
                ? 'Wait for more updates · until a push, an author comment, a reply in your threads, or failing checks pass'
                : 'Wait for more updates · until a push, an author comment, or a reply in your threads'}
            describeChild
          >
            <IconButton
              size="small"
              color={waiting ? 'primary' : 'secondary'}
              className="review-wait-toggle"
              aria-label={`Wait for more updates on PR ${pr.id}`}
              aria-pressed={waiting}
              onClick={() => onReviewWait(pr, !waiting)}
              sx={reviewWaitToggleSx}
            >
              <Icon href={svgHourglass} />
            </IconButton>
          </AppTooltip>
        ) : null}
      </Box>
      {step.detail || queueable.length || queued || pr.isDraft || canComplete || completion ? (
        <Typography
          component="div"
          variant="body-sm"
          sx={{ ...subLineSx, display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1, pl: 5 }}
        >
          {step.detail ? <span>{step.detail}</span> : null}
          {canPublish ? (
            <Button
              size="small"
              variant="text"
              startIcon={<Icon href={svgSend} />}
              aria-label={`Publish draft PR ${pr.id}`}
              onClick={() => {
                setPublishError(null)
                setPublishDialogOpen(true)
              }}
              sx={{ ...(step.detail ? {} : leadingButtonSx), whiteSpace: 'nowrap' }}
            >
              Publish
            </Button>
          ) : null}
          {queueable.length ? (
            <Button
              size="small"
              variant="text"
              startIcon={<Icon href={svgPlay} />}
              aria-label={`${queueLabel} for PR ${pr.id}: ${queueable.map((check) => check.name).join(', ')}`}
              onClick={() => {
                setError(null)
                setDialogChecks(queueable)
              }}
              sx={{ ...(step.detail || canPublish ? {} : leadingButtonSx), whiteSpace: 'nowrap' }}
            >
              {queueLabel}
            </Button>
          ) : null}
          {queued ? (
            <Box component="span" role="status" sx={{ color: 'success.main' }}>
              {step.detail || canPublish || queueable.length ? '· ' : null}Queued
            </Box>
          ) : null}
          {showPublished ? (
            <Box component="span" role="status" sx={{ color: 'success.main' }}>
              {step.detail || queueable.length || queued ? '· ' : null}Published
            </Box>
          ) : null}
          {canComplete ? (
            <Button
              size="small"
              variant="text"
              startIcon={<Icon href={svgGitMerge} />}
              aria-label={`Complete PR ${pr.id}`}
              onClick={() => setCompleteDialogOpen(true)}
              sx={{ ...(step.detail ? {} : leadingButtonSx), whiteSpace: 'nowrap' }}
            >
              Complete
            </Button>
          ) : null}
          {completion ? (
            <Box component="span" role="status" sx={{ color: 'success.main' }}>
              {step.detail ? '· ' : null}{completion === 'completed' ? 'Completed' : 'Completing'}
            </Box>
          ) : null}
        </Typography>
      ) : null}
      {dialogChecks ? (
        <Dialog open onClose={() => !queueing && closeDialog()} fullWidth maxWidth="xs">
          <DialogTitle>{dialogChecks.length === 1 ? 'Queue expired validation?' : `Queue ${dialogChecks.length} expired validations?`}</DialogTitle>
          <DialogContent>
            <Typography variant="body-sm">
              Queue {quoteNames(dialogChecks)} for PR {pr.id}? {dialogChecks.length === 1 ? 'It is' : 'Each is'} checked against
              Azure DevOps again first, and only queues if its previous build has finished and the required policy is still expired.
            </Typography>
            {error ? <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>{error}</Alert> : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={closeDialog} disabled={queueing}>Cancel</Button>
            <Button variant="contained" onClick={confirmQueue} disabled={queueing}>
              {queueing ? 'Queueing…' : dialogChecks.length === 1 ? 'Queue validation' : 'Queue validations'}
            </Button>
          </DialogActions>
        </Dialog>
      ) : null}
      {publishDialogOpen ? (
        <Dialog open onClose={() => !publishing && closePublishDialog()} fullWidth maxWidth="xs">
          <DialogTitle>Publish draft PR?</DialogTitle>
          <DialogContent>
            <Typography variant="body-sm">
              Publish PR {pr.id}? Azure DevOps adds its required reviewers, evaluates branch policies, and opens it for voting.
            </Typography>
            {publishError ? <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>{publishError}</Alert> : null}
          </DialogContent>
          <DialogActions>
            <Button onClick={closePublishDialog} disabled={publishing}>Cancel</Button>
            <Button variant="contained" onClick={confirmPublish} disabled={publishing} autoFocus>
              {publishing ? 'Publishing…' : 'Publish'}
            </Button>
          </DialogActions>
        </Dialog>
      ) : null}
      {/* A reload that finds a newer push, a new vote, or a failing check closes the dialog along with the button. */}
      {completeDialogOpen && canComplete ? (
        <CompletePullRequestDialog
          pr={pr}
          onLoadMergeStrategies={onLoadMergeStrategies}
          onComplete={onComplete}
          onClose={() => setCompleteDialogOpen(false)}
          onCompleted={(result) => {
            setCompletion(result)
            setCompleteDialogOpen(false)
          }}
        />
      ) : null}
    </TableCell>
  )
}

const PullRequestRow = memo(function PullRequestRow({
  pr,
  orgName,
  projectName,
  currentUserId,
  attentionFacet,
  reloading,
  onReload,
  onQueue,
  onPublish,
  onLoadMergeStrategies,
  onComplete,
  onReviewWait,
}: {
  pr: TeamPullRequest
  orgName: string
  projectName: string
  currentUserId?: string
  attentionFacet: PullRequestAttentionFacet | null
  /** Being read again manually or after an action on it. */
  reloading: boolean
  onReload: ReloadPullRequest
  onQueue: QueueValidation
  onPublish: PublishDraft
  onLoadMergeStrategies: LoadMergeStrategies
  onComplete: CompletePr
  onReviewWait: ChangeReviewWait
}) {
  const matches = attentionFacet ? hasAttentionFacet(pr, attentionFacet, { currentUserId }) : true
  const [reloadError, setReloadError] = useState<string | null>(null)
  const reload = async () => {
    setReloadError(null)
    try {
      await onReload(pr)
    } catch (reason) {
      setReloadError(reason instanceof Error ? reason.message : 'Unable to reload this pull request.')
    }
  }

  return (
    <TableRow
      data-emphasis={attentionFacet ? (matches ? 'match' : 'dim') : undefined}
      aria-busy={reloading || undefined}
      sx={{ '&:hover': { bgcolor: 'action.hover' }, '& > th, & > td': { verticalAlign: 'top' } }}
    >
      <PullRequestCell pr={pr} orgName={orgName} projectName={projectName} reloading={reloading} reloadError={reloadError} onReload={() => void reload()} />
      <TableCell><PersonLabel person={pr.author} emptyLabel={UNKNOWN_AUTHOR_LABEL} /></TableCell>
      <AgeCell pr={pr} />
      <GatesCell pr={pr} />
      <NextStepCell
        pr={pr}
        currentUserId={currentUserId}
        reloading={reloading}
        onQueue={onQueue}
        onPublish={onPublish}
        onLoadMergeStrategies={onLoadMergeStrategies}
        onComplete={onComplete}
        onReviewWait={onReviewWait}
      />
    </TableRow>
  )
})

export function PullRequestsPage({
  patConfigured,
  autoRefresh,
  queryEngine,
  teamOptions,
  selectedTeamId,
  onTeamChange,
  teamManagementUrl,
  rememberLastView,
  quickFilterInputRef,
}: PullRequestsPageProps) {
  const active = useActiveAppView() === 'pull-requests'
  const [view, setView] = useRememberedView('pull-requests', PULL_REQUEST_VIEWS, rememberLastView)
  // Each view keeps its own chip, such as To review's "Ready for your review", across views and visits.
  const [attentionFacets, setAttentionFacets] = useState(() => Object.fromEntries(
    PULL_REQUEST_VIEWS.map((key) => [key, loadPullRequestAttentionFacet(key)]),
  ) as Record<PullRequestView, PullRequestAttentionFacet | null>)
  const attentionFacet = attentionFacets[view]
  const setAttentionFacet = useCallback((facet: PullRequestAttentionFacet | null) => {
    setAttentionFacets((current) => ({ ...current, [view]: facet }))
    savePullRequestAttentionFacet(view, facet)
  }, [view])
  const [filter, setFilter] = useState('')
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [loaded, setLoaded] = useState<{ scope: string; result: TeamPullRequestInboxResult } | null>(null)
  const [pending, setPending] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const team = teamOptions.find((option) => option.id === selectedTeamId)
  const scope = JSON.stringify([team?.id, team?.orgName, team?.projectName, team?.repoName, team?.teamName])
  const canLoad = patConfigured && Boolean(queryEngine && team)
  const loading = active && canLoad && pending
  const currentData = loaded?.scope === scope ? loaded.result : null
  const syncedAt = currentData?.syncedAt ?? null

  useEffect(() => {
    if (!active || !patConfigured || !queryEngine || !team) return
    const controller = new AbortController()
    let cancelled = false
    setPending(true)
    setError(null)
    queryEngine.getTeamPullRequestInbox(team, controller.signal, { forceRefresh: refreshVersion > 0 })
      .then((result) => {
        if (!cancelled) setLoaded({ scope, result })
      })
      .catch((reason: unknown) => {
        if (cancelled || controller.signal.aborted) return
        setError(reason instanceof Error ? reason.message : 'Unable to load pull requests.')
      })
      .finally(() => {
        if (!cancelled) setPending(false)
      })
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [active, patConfigured, queryEngine, team, scope, refreshVersion])

  const refresh = useCallback(() => {
    setPending(true)
    setRefreshVersion((version) => version + 1)
  }, [])
  useAutoRefresh({
    options: autoRefresh,
    active: active && canLoad,
    scope,
    syncedAt,
    isLoading: loading,
    onRefresh: refresh,
  })
  // "Wait for more updates" holds a PR at Waiting on author in this browser until something newer answers the user.
  const [reviewWaits, setReviewWaits] = useState(loadPullRequestReviewWaits)
  const savedReviewWaits = useRef(reviewWaits)
  useEffect(() => {
    if (savedReviewWaits.current === reviewWaits) return
    savedReviewWaits.current = reviewWaits
    savePullRequestReviewWaits(reviewWaits)
  }, [reviewWaits])
  useEffect(() => {
    // Without the user's identity no PR has their feedback, so the load can't tell which waits have ended.
    if (currentData?.currentUserId) setReviewWaits((current) => prunePullRequestReviewWaits(current, currentData.items))
  }, [currentData])
  const changeReviewWait = useCallback<ChangeReviewWait>((pr, waiting) => setReviewWaits((current) =>
    waiting ? addPullRequestReviewWait(current, pr) : removePullRequestReviewWait(current, pr)), [])
  const allItems = useMemo(
    () => applyPullRequestReviewWaits(currentData?.items ?? [], reviewWaits),
    [currentData, reviewWaits],
  )
  const viewItems = useMemo(() => getPullRequestsForView(allItems, view, currentData?.currentUserId), [allItems, currentData?.currentUserId, view])
  // Like the Backlog, the quick filter narrows the rows and the chips count among them; the snapshot keeps the whole view.
  const filteredItems = useMemo(
    () => filterPullRequests(viewItems, filter, currentData?.currentUserId),
    [viewItems, filter, currentData?.currentUserId],
  )
  const currentUserId = currentData?.currentUserId
  const viewFacets = useMemo(() => FACETS.filter((facet) => PULL_REQUEST_VIEW_FACETS[view].includes(facet.key)), [view])
  const facetCounts = useMemo(() => Object.fromEntries(
    viewFacets.map((facet) => [facet.key, filteredItems.filter((pr) => hasAttentionFacet(pr, facet.key, { currentUserId })).length]),
  ) as Record<PullRequestAttentionFacet, number>, [currentUserId, filteredItems, viewFacets])
  const highlightedCount = attentionFacet
    ? facetCounts[attentionFacet] ?? 0
    : filteredItems.length
  const toggleValidationHighlight = useCallback(
    () => setAttentionFacet(attentionFacet === 'validation' ? null : 'validation'),
    [attentionFacet, setAttentionFacet],
  )
  const sortedItems = useMemo(() => [...filteredItems].sort((left, right) => {
    const leftOpened = openedAt(left)
    const rightOpened = openedAt(right)
    return leftOpened === rightOpened ? 0 : leftOpened < rightOpened ? -1 : 1
  }), [filteredItems])

  // Rows being read again, with how many reads each has in flight.
  const [reloadingRows, setReloadingRows] = useState<ReadonlyMap<string, number>>(() => new Map())
  const inboxTeamId = currentData?.teamId
  /** Reads only this PR, keeping the other rows in place even when the request fails. */
  const readRow = useCallback<ReloadPullRequest>(async (pr) => {
    if (!queryEngine || !team || !inboxTeamId) {
      throw new Error('Pull request context is unavailable. Refresh the page before reloading this PR.')
    }
    const key = `${scope}:${rowKey(pr)}`
    const requestScope = scope
    setReloadingRows((current) => new Map(current).set(key, (current.get(key) ?? 0) + 1))
    try {
      const row = await queryEngine.reloadTeamPullRequest(team, pr, { teamId: inboxTeamId, currentUserId })
      setLoaded((current) => current?.scope === requestScope
        ? { ...current, result: replaceTeamPullRequest(current.result, pr, row) }
        : current)
    } finally {
      setReloadingRows((current) => {
        const next = new Map(current)
        const remaining = (current.get(key) ?? 1) - 1
        if (remaining > 0) next.set(key, remaining)
        else next.delete(key)
        return next
      })
    }
  }, [currentUserId, inboxTeamId, queryEngine, scope, team])

  // After a write, fall back to a full refresh rather than leave an unconfirmed action showing.
  const reloadRow = useCallback<ReloadPullRequest>(async (pr) => {
    try {
      await readRow(pr)
    } catch {
      refresh()
    }
  }, [readRow, refresh])

  const queueValidation = useCallback<QueueValidation>(async (pr, checks) => {
    if (!queryEngine || !team) throw new Error('Select a team before queueing validation.')
    const outcome: QueueOutcome = { queued: [], failed: [] }
    for (const check of checks) {
      try {
        await queryEngine.requeueExpiredPullRequestBuild(team, pr, check.evaluationId)
        outcome.queued.push(check)
      } catch (reason) {
        outcome.failed.push({ check, message: reason instanceof Error ? reason.message : 'Unable to queue this validation.' })
      }
    }
    if (outcome.queued.length) void reloadRow(pr)
    return outcome
  }, [queryEngine, reloadRow, team])

  const publishDraft = useCallback<PublishDraft>(async (pr) => {
    if (!queryEngine || !team) throw new Error('Select a team before publishing a draft.')
    await queryEngine.publishDraftPullRequest(team, pr)
    void reloadRow(pr)
  }, [queryEngine, reloadRow, team])

  const loadMergeStrategies = useCallback<LoadMergeStrategies>(async (pr, signal) => {
    if (!queryEngine || !team) throw new Error('Select a team before completing a PR.')
    return queryEngine.getAllowedMergeStrategies(team, pr, signal)
  }, [queryEngine, team])

  const completePr = useCallback<CompletePr>(async (pr, options) => {
    if (!queryEngine || !team) throw new Error('Select a team before completing a PR.')
    const completion = await queryEngine.completePullRequest(team, pr, options)
    void reloadRow(pr)
    return completion
  }, [queryEngine, reloadRow, team])

  return (
    <Box sx={{ flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
      <PageToolbar iconHref={svgGitMerge} title="Pull requests" isPageTitle wrap>
        <QuickFilterField
          label="Quick filter pull requests" value={filter} onChange={setFilter} onClear={() => setFilter('')}
          inputRef={quickFilterInputRef} disabled={!canLoad}
          resultStatus={currentData && !loading ? formatPullRequestCount(filteredItems.length, viewItems.length) : ''}
        />
        <Box sx={{ ml: 'auto', display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center', gap: 1.25, minWidth: 0 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <Typography variant="body-sm" sx={{ fontWeight: 700, whiteSpace: 'nowrap', '@container (max-width: 960px)': { display: 'none' } }}>
              View
            </Typography>
            <ToggleButtonGroup
              size="small" exclusive value={view} aria-label="Pull request view"
              onChange={(_event, value: PullRequestView | null) => {
                if (value) setView(value)
              }}
            >
              {PULL_REQUEST_VIEWS.map((key) => (
                <ToggleButton key={key} value={key} render={<Button size="small" startIcon={<Icon href={VIEW_OPTIONS[key].icon} />} />}>
                  {VIEW_OPTIONS[key].label}
                </ToggleButton>
              ))}
            </ToggleButtonGroup>
          </Box>
          <TeamToolbarControls
            teamOptions={teamOptions}
            selectedTeamId={selectedTeamId}
            onTeamChange={onTeamChange}
            teamManagementUrl={teamManagementUrl}
            dividerOffset={0}
          >
            <SyncStatus syncedAt={canLoad ? syncedAt : null} isLoading={loading} />
            <IconButton label="Refresh" onClick={refresh} disabled={!canLoad || loading} aria-busy={loading || undefined}>
              {loading ? <CircularProgress size={16} aria-hidden="true" /> : <Icon href={svgCloudSync} />}
            </IconButton>
          </TeamToolbarControls>
        </Box>
      </PageToolbar>

      {loading ? <PullRequestsLoadingState viewLabel={VIEW_OPTIONS[view].label} /> : (
        <AttentionBar
          facets={viewFacets}
          facetCounts={facetCounts}
          totalItems={filteredItems.length}
          activeFacet={attentionFacet}
          highlightedCount={highlightedCount}
          onChange={setAttentionFacet}
          itemNoun={['pull request', 'pull requests']}
        />
      )}

      {/* Keep the rows mounted during refresh so queue confirmations and outcomes survive it. */}
      <Box component="section" aria-label={VIEW_OPTIONS[view].label} hidden={loading} sx={{ flex: 1, minHeight: 0, '&:not([hidden])': { display: 'flex' }, flexDirection: 'column', overflow: 'auto', p: 2, containerType: 'inline-size', containerName: 'pr-content' }}>
        {!patConfigured ? <Alert severity="info">Add an Azure DevOps PAT in Settings to load pull requests.</Alert> : null}
        {patConfigured && !teamOptions.length ? <Alert severity="info">Add a team in Settings to load pull requests.</Alert> : null}
        {currentData?.currentUserUnavailable ? (
          <Alert severity="warning" sx={{ mb: 1 }}>
            Azure DevOps could not identify the signed-in user. Only team-assigned PRs are included;
            PRs assigned directly to you, “My PRs”, and “To review” are unavailable.
          </Alert>
        ) : null}
        {currentData?.groupMembershipUnavailable ? (
          <Alert severity="warning" sx={{ mb: 1 }}>
            Membership in other groups could not be verified. “To review” still considers
            assignments to you and the configured team, but may miss assignments through other groups.
          </Alert>
        ) : null}
        {error ? (
          <Alert severity="error" role="alert" action={<Button size="small" onClick={refresh}>Retry</Button>}>
            {error}
          </Alert>
        ) : null}
        {currentData ? (
          <PullRequestQueueSnapshot
            items={viewItems}
            validationHighlighted={attentionFacet === 'validation'}
            onToggleValidation={toggleValidationHighlight}
          />
        ) : null}
        {currentData && !loading && !error && !viewItems.length ? (
          <Paper variant="outlined" sx={{ p: 3, textAlign: 'center' }}>
            <Typography variant="body-md">
              {view === 'team'
                ? 'No active pull requests in the configured repository are assigned to this team or to you for review.'
                : view === 'ready-for-me'
                  ? 'No active pull requests assigned to you are waiting on your approval.'
                  : 'You have no active pull requests in the configured repository.'}
            </Typography>
          </Paper>
        ) : null}
        {viewItems.length && !filteredItems.length ? (
          <Paper variant="outlined" role="status" sx={{ p: 3, textAlign: 'center' }}>
            <Typography variant="body-md">
              {`No pull requests match the quick filter. Clear it to see ${VIEW_OPTIONS[view].label}.`}
            </Typography>
          </Paper>
        ) : null}
        {filteredItems.length ? (
          <TableContainer
            component={Paper}
            variant="outlined"
            role="region"
            aria-label={`${VIEW_OPTIONS[view].label} table`}
            tabIndex={0}
            sx={{
              // Keep visually hidden labels inside the scrolling region.
              position: 'relative',
              flex: '1 1 auto', minHeight: 0, maxWidth: '100%', overflow: 'auto',
              '@container pr-content (max-width: 48rem)': { flex: '0 0 auto' },
            }}
          >
            <Table size="small" stickyHeader sx={{ minWidth: 1108, tableLayout: 'fixed', ...dimmedRowsSx, ...revealRowActions }}>
              <TableCell component="caption" sx={visuallyHiddenSx}>
                Open pull requests, oldest first, with their author, time open and latest activity, completion gates, and next step.
                Progress segments represent required checks, review, and readiness to complete.
              </TableCell>
              <colgroup>
                <col />
                {FIXED_COLUMNS.map((column, index) => <Box key={index} component="col" sx={columnWidthSx(column)} />)}
              </colgroup>
              <TableHead>
                <TableRow>
                  {['Pull request', 'Author', 'Open for', 'Completion gates', 'Next step'].map((heading) => (
                    <TableCell
                      key={heading}
                      component="th"
                      scope="col"
                      sortDirection={heading === 'Open for' ? 'desc' : false}
                      sx={{ ...stickyHeadCellSx, fontWeight: 700 }}
                    >
                      {heading}
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody component={StableTableBody}>
                {sortedItems.map((pr) => (
                  <PullRequestRow
                    key={rowKey(pr)}
                    pr={pr}
                    orgName={team?.orgName ?? ''}
                    projectName={team?.projectName ?? ''}
                    currentUserId={currentData?.currentUserId}
                    attentionFacet={attentionFacet}
                    reloading={reloadingRows.has(`${scope}:${rowKey(pr)}`)}
                    onReload={readRow}
                    onQueue={queueValidation}
                    onPublish={publishDraft}
                    onLoadMergeStrategies={loadMergeStrategies}
                    onComplete={completePr}
                    onReviewWait={changeReviewWait}
                  />
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ) : null}
      </Box>
    </Box>
  )
}
