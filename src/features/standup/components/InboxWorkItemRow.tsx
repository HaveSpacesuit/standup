import { memo, useMemo } from 'react'
import { Box, Typography } from '@mui/material'
import type { TeamProfile } from '../../../appSettings'
import type { TeamPullRequest } from '../../../ado/queryEngine'
import { workItemUrlFor } from '../../../ado/workItemPatch'
import type { AssignmentPullRequestActions } from '../hooks/useAssignmentPullRequests'
import { getPullRequestKey, getSoleBlockerChecks } from '../utils/assignmentPullRequests'
import { getRowPullRequests, hasPullRequestQuickAction, type InboxEntry } from '../utils/inboxEntries'
import type { AssignmentRow } from '../utils/myAssignments'
import { AssignmentPullRequestRow } from './AssignmentPullRequestRow'
import { DevelopmentCardStep } from './DevelopmentCardStep'
import { PullRequestQuickAction } from './InboxPullRequestRow'
import { InboxRow, type InboxHideAction } from './InboxSection'
import { WorkItemTypeIcon } from './WorkItemCardParts'
import { StateLabel } from './WorkItemFields'
import { WorkItemTitle } from './WorkItemTitle'
import { TERTIARY_TEXT_COLOR, formatShortAge } from './developmentCardDisplay'
import { getAssignmentCardStep } from './myAssignmentsDisplay'
import { getPullRequestTableStep } from './pullRequestTableDisplay'
import { useWorkItemEditing } from './workItemEditingContext'
import { workItemTitleCellSx } from './workItemTableDisplay'

const NOT_RELOADING: ReadonlySet<string> = new Set()

type InboxWorkItemRowProps = {
  entry: InboxEntry<AssignmentRow>
  team: Pick<TeamProfile, 'orgName' | 'projectName'>
  currentIterationName: string | null
  /** The pull request inbox's pull requests that link to the item. */
  inboxPullRequests?: readonly TeamPullRequest[]
  /** The item is on the board and the viewer's, so its pull requests can be acted on. */
  editable: boolean
  currentUserId?: string
  pullRequestActions?: AssignmentPullRequestActions
  reloadingPullRequests?: ReadonlySet<string>
  /** Reads one pull request again, keeping the rest of the list in place. */
  onReloadPullRequest?: (pr: TeamPullRequest) => void
  onHide: (entry: InboxEntry<AssignmentRow>, action: InboxHideAction) => void
}

/**
 * A work item whose next move is the viewer's: its title, where it stands and its pull requests, as on My assignments,
 * without drafts. The quick action belongs to the first of its pull requests that has one, and Refresh reads the item
 * and its pull requests again.
 */
export const InboxWorkItemRow = memo(function InboxWorkItemRow({
  entry,
  team,
  currentIterationName,
  inboxPullRequests,
  editable,
  currentUserId,
  pullRequestActions,
  reloadingPullRequests = NOT_RELOADING,
  onReloadPullRequest,
  onHide,
}: InboxWorkItemRowProps) {
  const { item, openPullRequests } = entry.value
  const editing = useWorkItemEditing()
  const workItemUrl = item.workItemUrl ?? workItemUrlFor(team, item.id)
  const reloadable = useMemo(() => ({ ...item, workItemUrl }), [item, workItemUrl])
  const step = getAssignmentCardStep(entry.value, currentIterationName)
  const age = formatShortAge(item.recentActivityAt)
  const pullRequests = useMemo(() => getRowPullRequests(openPullRequests, inboxPullRequests), [openPullRequests, inboxPullRequests])
  const repositories = new Set(pullRequests.map(({ summary }) => summary.repositoryName))
  const inbox = pullRequests.flatMap(({ inbox: pr }) => (pr ? [pr] : []))

  const quick = useMemo(() => {
    if (!editable || !pullRequestActions) return null
    for (const { inbox: pr } of pullRequests) {
      if (!pr) continue
      const queueChecks = getSoleBlockerChecks(pr)
      const completable = Boolean(getPullRequestTableStep(pr, currentUserId).canComplete)
      if (hasPullRequestQuickAction(pr, queueChecks, completable)) return { pr, queueChecks, completable }
    }
    return null
  }, [editable, pullRequestActions, pullRequests, currentUserId])

  const busy = (editing?.editor.isBusy(reloadable) ?? false) || inbox.some((pr) => reloadingPullRequests.has(getPullRequestKey(pr)))
  const refresh = {
    busy,
    onRefresh: () => {
      void editing?.editor.reload(reloadable)
      for (const pr of inbox) onReloadPullRequest?.(pr)
    },
  }

  return (
    <InboxRow
      itemLabel={`work item ${item.id}`}
      data-inbox-key={entry.key}
      onHide={(action) => onHide(entry, action)}
      refresh={refresh}
      quickAction={quick && pullRequestActions
        ? <PullRequestQuickAction key={getPullRequestKey(quick.pr)} {...quick} actions={pullRequestActions} />
        : undefined}
    >
      <Box sx={{ ...workItemTitleCellSx, minWidth: 0 }}>
        <WorkItemTitle item={{ id: item.id, title: item.title, tags: item.tags, workItemUrl }} icon={<WorkItemTypeIcon item={item} />} />
      </Box>
      <Typography component="div" variant="body-sm" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, color: TERTIARY_TEXT_COLOR }}>
        <StateLabel state={item.state} />
        {age ? <span>{age === 'now' ? 'Updated just now' : `Updated ${age} ago`}</span> : null}
      </Typography>
      {step ? <Box sx={{ '& > *': { mt: 0 } }}><DevelopmentCardStep step={step} /></Box> : null}
      {pullRequests.map((pullRequest) => {
        const key = getPullRequestKey(pullRequest.summary)
        return (
          <AssignmentPullRequestRow
            key={key}
            pullRequest={pullRequest}
            showRepository={repositories.size > 1}
            currentUserId={currentUserId}
            reloading={reloadingPullRequests.has(key)}
          />
        )
      })}
    </InboxRow>
  )
})
