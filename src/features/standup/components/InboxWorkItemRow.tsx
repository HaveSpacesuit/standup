import { memo, useMemo } from 'react'
import { Box, ListItemIcon, ListItemText, MenuItem, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgWindowPopout from '@stratakit/icons/window-popout.svg'
import type { TeamProfile } from '../../../appSettings'
import type { TeamPullRequest } from '../../../ado/queryEngine'
import { workItemUrlFor } from '../../../ado/workItemPatch'
import type { AssignmentPullRequestActions } from '../hooks/useAssignmentPullRequests'
import { getPullRequestKey } from '../utils/assignmentPullRequests'
import { getRowPullRequests, type InboxEntry } from '../utils/inboxEntries'
import type { AssignmentRow } from '../utils/myAssignments'
import { AssignmentPullRequestRow } from './AssignmentPullRequestRow'
import { DevelopmentCardStep } from './DevelopmentCardStep'
import { InboxRow, type InboxHideAction } from './InboxSection'
import { EditTagsButton, WorkItemActions } from './WorkItemActions'
import { WorkItemTypeIcon } from './WorkItemCardParts'
import { StateLabel } from './WorkItemFields'
import { WorkItemTitle } from './WorkItemTitle'
import { TERTIARY_TEXT_COLOR, formatShortAge } from './developmentCardDisplay'
import { getAssignmentCardStep } from './myAssignmentsDisplay'
import { getEditableRowProps, useWorkItemEditing } from './workItemEditingContext'
import { workItemTitleCellSx } from './workItemTableDisplay'

const NOT_RELOADING: ReadonlySet<string> = new Set()

type InboxWorkItemRowProps = {
  entry: InboxEntry<AssignmentRow>
  team: Pick<TeamProfile, 'orgName' | 'projectName'>
  currentIterationName: string | null
  /** The pull request inbox's pull requests that link to the item. */
  inboxPullRequests?: readonly TeamPullRequest[]
  /** The item is on the board and the viewer's: its tags can be changed and its pull requests acted on. */
  editable: boolean
  currentUserId?: string
  pullRequestActions?: AssignmentPullRequestActions
  reloadingPullRequests?: ReadonlySet<string>
  onHide: (entry: InboxEntry<AssignmentRow>, action: InboxHideAction) => void
}

/** A work item whose next move is the viewer's: the same title, tags, edit buttons and pull request actions as My assignments, without drafts. */
export const InboxWorkItemRow = memo(function InboxWorkItemRow({
  entry,
  team,
  currentIterationName,
  inboxPullRequests,
  editable,
  currentUserId,
  pullRequestActions,
  reloadingPullRequests = NOT_RELOADING,
  onHide,
}: InboxWorkItemRowProps) {
  const { item, openPullRequests } = entry.value
  const editing = useWorkItemEditing()
  const workItemUrl = item.workItemUrl ?? workItemUrlFor(team, item.id)
  const editableItem = useMemo(() => ({ ...item, workItemUrl }), [item, workItemUrl])
  const step = getAssignmentCardStep(entry.value, currentIterationName)
  const age = formatShortAge(item.recentActivityAt)
  const pullRequests = useMemo(() => getRowPullRequests(openPullRequests, inboxPullRequests), [openPullRequests, inboxPullRequests])
  const repositories = new Set(pullRequests.map(({ summary }) => summary.repositoryName))

  return (
    <InboxRow
      itemLabel={`work item ${item.id}`}
      data-inbox-key={entry.key}
      onHide={(action) => onHide(entry, action)}
      menuItems={(close) => [
        <MenuItem key="open" component="a" href={workItemUrl} target="_blank" rel="noopener noreferrer" onClick={close}>
          <ListItemIcon><Icon href={svgWindowPopout} /></ListItemIcon>
          <ListItemText>Open in a new tab</ListItemText>
        </MenuItem>,
      ]}
      rowProps={editable ? getEditableRowProps(editing, editableItem) : undefined}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, ...workItemTitleCellSx, '& > :not(.row-tools)': { minWidth: 0 }, '& > .row-tools': { ml: 'auto', my: -0.5, flex: 'none', display: 'inline-flex' } }}>
        <WorkItemTitle
          item={editable ? editableItem : { id: item.id, title: item.title, tags: item.tags, workItemUrl }}
          icon={<WorkItemTypeIcon item={item} />}
          editableTags={editable}
          tagsAction={editable ? <EditTagsButton item={editableItem} /> : undefined}
        />
        {editable ? <Box className="row-tools"><WorkItemActions item={editableItem} /></Box> : null}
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
            actions={editable ? pullRequestActions : undefined}
            reloading={reloadingPullRequests.has(key)}
          />
        )
      })}
    </InboxRow>
  )
})
