import { memo, useState } from 'react'
import { Box, Button, IconButton, Link, MenuItem, ListItemIcon, ListItemText, Typography, Badge } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgGitMerge from '@stratakit/icons/git-merge.svg'
import svgHourglass from '@stratakit/icons/hourglass.svg'
import svgPlay from '@stratakit/icons/play.svg'
import svgSend from '@stratakit/icons/send.svg'
import svgWindowPopout from '@stratakit/icons/window-popout.svg'
import type { TeamPullRequest } from '../../../ado/queryEngine'
import { workItemUrlFor } from '../../../ado/workItemPatch'
import type { AssignmentPullRequestActions } from '../hooks/useAssignmentPullRequests'
import { usePullRequestActions } from '../hooks/usePullRequestActions'
import type { InboxEntry, InboxPullRequest } from '../utils/inboxEntries'
import { hasFailingReviewCheck } from '../utils/teamPullRequestViews'
import { AppTooltip } from './AppTooltip'
import { InboxRow, type InboxHideAction } from './InboxSection'
import { PullRequestActionDialogs } from './PullRequestActionDialogs'
import { getToneColor } from './developmentCardDisplay'

const statusSx = { color: 'success.main', px: 1.5, fontSize: 11 } as const

// Pressed, it keeps StrataKit's active ghost-button look: accent icon on an accent glow.
const reviewWaitToggleSx = {
  '&[aria-pressed="true"]': { backgroundColor: 'var(--stratakit-color-bg-glow-on-surface-accent-pressed)' },
  '@media (forced-colors: active)': {
    '&[aria-pressed="true"]': { forcedColorAdjust: 'none', color: 'SelectedItemText !important', backgroundColor: 'SelectedItem !important' },
  },
} as const

type InboxPullRequestRowProps = {
  entry: InboxEntry<InboxPullRequest>
  team: { orgName: string; projectName: string }
  actions: AssignmentPullRequestActions
  /** Set on To review rows, where the reviewer can ask to hear about the next update only. */
  onReviewWait?: (pr: TeamPullRequest, waiting: boolean) => void
  onHide: (entry: InboxEntry<InboxPullRequest>, action: InboxHideAction) => void
}

/** A pull request in the Inbox: where it stands, then the buttons to publish, validate or complete it, or to wait on it. */
export const InboxPullRequestRow = memo(function InboxPullRequestRow({ entry, team, actions, onReviewWait, onHide }: InboxPullRequestRowProps) {
  const { pr, step, soleBlocker } = entry.value
  const state = usePullRequestActions({
    pr,
    queueChecks: soleBlocker,
    completable: Boolean(step.canComplete),
    onQueue: actions.onQueue,
    onPublish: actions.onPublish,
  })
  const { queueable, queued, canPublish, showPublished, canComplete, completion, queueLabel } = state
  const emphasized = step.tone !== 'neutral'
  const waiting = step.reviewWait === 'waiting'
  const [openWorkItems, setOpenWorkItems] = useState(false)
  const hasButtons = canPublish || queueable.length > 0 || queued || showPublished || canComplete || Boolean(completion)

  return (
    <InboxRow
      itemLabel={`PR ${pr.id}`}
      data-inbox-key={entry.key}
      onHide={(action) => onHide(entry, action)}
      menuItems={(close) => [
        <MenuItem key="open" component="a" href={pr.url} target="_blank" rel="noopener noreferrer" onClick={close}>
          <ListItemIcon><Icon href={svgWindowPopout} /></ListItemIcon>
          <ListItemText>Open in a new tab</ListItemText>
        </MenuItem>,
      ]}
    >
      <Box sx={{ minWidth: 0 }}>
        <Link href={pr.url} target="_blank" rel="noopener noreferrer" underline="hover" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
          {pr.title}
        </Link>
        {pr.isDraft ? <>{' '}<Badge variant="inline" type="outlined" size="small" max={Infinity} badgeContent="Draft" /></> : null}
        <Typography component="div" variant="body-sm" sx={{ color: 'text.secondary', overflowWrap: 'anywhere' }}>
          {`PR ${pr.id} · ${pr.repositoryName}${pr.targetBranch ? ` → ${pr.targetBranch}` : ''}`}
          {pr.linkedWorkItems.length > 0 ? (
            <>
              {' · '}
              {pr.linkedWorkItems.slice(0, openWorkItems ? undefined : 2).map((item, index) => (
                <span key={item.id}>
                  {index > 0 ? ', ' : null}
                  <Link href={workItemUrlFor(team, item.id)} target="_blank" rel="noopener noreferrer" underline="hover" color="inherit">
                    {`#${item.id}`}
                  </Link>
                </span>
              ))}
              {!openWorkItems && pr.linkedWorkItems.length > 2 ? (
                <>
                  {' '}
                  <Link component="button" type="button" underline="hover" color="inherit" onClick={() => setOpenWorkItems(true)} aria-label={`Show ${pr.linkedWorkItems.length - 2} more linked work items`}>
                    {`+${pr.linkedWorkItems.length - 2}`}
                  </Link>
                </>
              ) : null}
            </>
          ) : null}
        </Typography>
      </Box>
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, color: emphasized ? getToneColor(step.tone) : 'text.primary', fontWeight: emphasized ? 600 : 400 }}>
        <Box component="span" sx={{ display: 'inline-flex', flex: '0 0 auto', mt: '2px' }}>
          <Icon href={step.iconHref} />
        </Box>
        <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
          {step.tooltip && step.tooltip !== step.text ? (
            <AppTooltip title={step.tooltip} describeChild><Box component="span" tabIndex={0}>{step.text}</Box></AppTooltip>
          ) : <span>{step.text}</span>}
          {step.detail ? <Typography component="span" variant="body-sm" sx={{ ml: 1, color: 'text.secondary', fontWeight: 400 }}>{step.detail}</Typography> : null}
        </Box>
        {step.reviewWait && onReviewWait ? (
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
              aria-label={`Wait for more updates on PR ${pr.id}`}
              aria-pressed={waiting}
              onClick={() => onReviewWait(pr, !waiting)}
              sx={{ flex: 'none', ml: 'auto', my: -0.5, ...reviewWaitToggleSx }}
            >
              <Icon href={svgHourglass} />
            </IconButton>
          </AppTooltip>
        ) : null}
      </Box>
      {hasButtons ? (
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 0.5, ml: -1.5 }}>
          {canPublish ? (
            <Button size="small" variant="text" startIcon={<Icon href={svgSend} />} aria-label={`Publish draft PR ${pr.id}`} onClick={state.openPublish} sx={{ whiteSpace: 'nowrap' }}>
              Publish
            </Button>
          ) : null}
          {queueable.length ? (
            <Button
              size="small"
              variant="text"
              startIcon={<Icon href={svgPlay} />}
              aria-label={`${queueLabel} for PR ${pr.id}: ${queueable.map((check) => check.name).join(', ')}`}
              onClick={state.openQueue}
              sx={{ whiteSpace: 'nowrap' }}
            >
              {queueLabel}
            </Button>
          ) : null}
          {canComplete ? (
            <Button size="small" variant="text" startIcon={<Icon href={svgGitMerge} />} aria-label={`Complete PR ${pr.id}`} onClick={state.openComplete} sx={{ whiteSpace: 'nowrap' }}>
              Complete
            </Button>
          ) : null}
          {queued ? <Box component="span" role="status" sx={statusSx}>Queued</Box> : null}
          {showPublished ? <Box component="span" role="status" sx={statusSx}>Published</Box> : null}
          {completion ? <Box component="span" role="status" sx={statusSx}>{completion === 'completed' ? 'Completed' : 'Completing'}</Box> : null}
        </Box>
      ) : null}
      <PullRequestActionDialogs pr={pr} dialogs={state.dialogs} onLoadMergeStrategies={actions.onLoadMergeStrategies} onComplete={actions.onComplete} />
    </InboxRow>
  )
})
