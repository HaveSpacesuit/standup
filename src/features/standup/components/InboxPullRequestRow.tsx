import { memo, useState } from 'react'
import { Box, IconButton, Link, ListItemIcon, ListItemText, MenuItem, Typography, Badge } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgGitMerge from '@stratakit/icons/git-merge.svg'
import svgHourglass from '@stratakit/icons/hourglass.svg'
import svgPlay from '@stratakit/icons/play.svg'
import svgSend from '@stratakit/icons/send.svg'
import type { TeamPullRequest } from '../../../ado/queryEngine'
import { workItemUrlFor } from '../../../ado/workItemPatch'
import type { AssignmentPullRequestActions } from '../hooks/useAssignmentPullRequests'
import { usePullRequestActions } from '../hooks/usePullRequestActions'
import { hasPullRequestQuickAction, type InboxEntry, type InboxPullRequest } from '../utils/inboxEntries'
import { hasFailingReviewCheck } from '../utils/teamPullRequestViews'
import { AppTooltip } from './AppTooltip'
import { InboxRow, type InboxHideAction } from './InboxSection'
import { PullRequestActionDialogs } from './PullRequestActionDialogs'
import { getToneColor } from './developmentCardDisplay'
import type { QueueableCheck } from './pullRequestTableDisplay'

const statusSx = { color: 'success.main', px: 1, fontSize: 11, whiteSpace: 'nowrap' } as const

/**
 * The one button that moves a pull request along in the Inbox: Complete when it can merge, else queue or re-run the
 * validations that alone block it, else publish a draft. Once done, what happened stays in the button's place.
 */
export function PullRequestQuickAction({ pr, queueChecks, completable, actions }: {
  pr: TeamPullRequest
  queueChecks: readonly QueueableCheck[]
  completable: boolean
  actions: AssignmentPullRequestActions
}) {
  const state = usePullRequestActions({ pr, queueChecks, completable, onQueue: actions.onQueue, onPublish: actions.onPublish })
  const { queueable, queued, canPublish, showPublished, canComplete, completion, queueLabel } = state

  let action = null
  if (canComplete) {
    action = (
      <IconButton size="small" label={`Complete PR ${pr.id}`} aria-haspopup="dialog" onClick={state.openComplete}>
        <Icon href={svgGitMerge} />
      </IconButton>
    )
  } else if (queueable.length > 0) {
    action = (
      <IconButton size="small" label={`${queueLabel} for PR ${pr.id}: ${queueable.map((check) => check.name).join(', ')}`} aria-haspopup="dialog" onClick={state.openQueue}>
        <Icon href={svgPlay} />
      </IconButton>
    )
  } else if (canPublish) {
    action = (
      <IconButton size="small" label={`Publish draft PR ${pr.id}`} aria-haspopup="dialog" onClick={state.openPublish}>
        <Icon href={svgSend} />
      </IconButton>
    )
  } else if (completion || queued || showPublished) {
    const text = completion ? (completion === 'completed' ? 'Completed' : 'Completing') : queued ? 'Queued' : 'Published'
    action = <Box component="span" role="status" sx={statusSx}>{text}</Box>
  }

  return (
    <>
      {action}
      <PullRequestActionDialogs pr={pr} dialogs={state.dialogs} onLoadMergeStrategies={actions.onLoadMergeStrategies} onComplete={actions.onComplete} />
    </>
  )
}

type InboxPullRequestRowProps = {
  entry: InboxEntry<InboxPullRequest>
  team: { orgName: string; projectName: string }
  actions: AssignmentPullRequestActions
  /** The pull request is being read again. */
  reloading: boolean
  /** Reads the pull request again, keeping the rest of the list in place. */
  onReload: (pr: TeamPullRequest) => void
  /** Set on To review rows, where the reviewer can ask to hear about the next update only. */
  onReviewWait?: (pr: TeamPullRequest, waiting: boolean) => void
  onHide: (entry: InboxEntry<InboxPullRequest>, action: InboxHideAction) => void
}

/** A pull request in the Inbox: where it stands, with the quick action that moves it along. */
export const InboxPullRequestRow = memo(function InboxPullRequestRow({ entry, team, actions, reloading, onReload, onReviewWait, onHide }: InboxPullRequestRowProps) {
  const { pr, step, soleBlocker } = entry.value
  const emphasized = step.tone !== 'neutral'
  const waiting = step.reviewWait === 'waiting'
  const [openWorkItems, setOpenWorkItems] = useState(false)
  const completable = Boolean(step.canComplete)

  return (
    <InboxRow
      itemLabel={`PR ${pr.id}`}
      data-inbox-key={entry.key}
      onHide={(action) => onHide(entry, action)}
      refresh={{ busy: reloading, onRefresh: () => onReload(pr) }}
      quickAction={hasPullRequestQuickAction(pr, soleBlocker, completable)
        ? <PullRequestQuickAction pr={pr} queueChecks={soleBlocker} completable={completable} actions={actions} />
        : undefined}
      menuItems={step.reviewWait && onReviewWait
        ? (close) => (
          <MenuItem
            onClick={() => {
              close()
              onReviewWait(pr, !waiting)
            }}
          >
            <ListItemIcon><Icon href={svgHourglass} /></ListItemIcon>
            <ListItemText
              slotProps={{ secondary: { variant: 'body-sm', sx: { color: 'text.secondary' } } }}
              primary={waiting ? 'Stop waiting for more updates' : 'Wait for more updates'}
              secondary={waiting
                ? undefined
                : hasFailingReviewCheck(pr)
                  ? 'Until a push, an author comment, a reply in your threads, or failing checks pass'
                  : 'Until a push, an author comment, or a reply in your threads'}
            />
          </MenuItem>
        )
        : undefined}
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
      </Box>
    </InboxRow>
  )
})
