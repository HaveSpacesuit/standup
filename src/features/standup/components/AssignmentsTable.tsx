import { memo, useId, useMemo, useState, type ReactNode } from 'react'
import { Box, Button, CircularProgress, IconButton, Menu, MenuItem, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import type { SxProps, Theme } from '@mui/material/styles'
import { Icon } from '@stratakit/mui'
import svgChevronDown from '@stratakit/icons/chevron-down.svg'
import svgChevronRight from '@stratakit/icons/chevron-right.svg'
import svgInfo from '@stratakit/icons/info.svg'
import type { TeamProfile } from '../../../appSettings'
import type { TeamPullRequest } from '../../../ado/queryEngine'
import type { EditableWorkItemField } from '../../../ado/workItemUpdateApi'
import { workItemUrlFor } from '../../../ado/workItemPatch'
import type { AssignmentPullRequestActions } from '../hooks/useAssignmentPullRequests'
import { getAssignmentPullRequests, getPullRequestKey } from '../utils/assignmentPullRequests'
import type { AssignmentChange } from '../utils/assignmentChanges'
import { formatEffortPoints } from '../utils/sprintEffortTotals'
import type { BacklogSprint, BacklogSprintResolver } from '../utils/backlogSprint'
import { ASSIGNMENT_GROUP_KEYS, DONE_WINDOWS, type AssignmentGroup, type AssignmentGroupKey, type AssignmentRow, type DoneWindow } from '../utils/myAssignments'
import { loadAssignmentsCollapsedGroups, saveAssignmentsCollapsedGroups } from '../utils/lastViews'
import { getEditableFields } from '../utils/workItemEditing'
import { AppTooltip as Tooltip } from './AppTooltip'
import { AssignmentPullRequestRow } from './AssignmentPullRequestRow'
import { DevelopmentCardStep } from './DevelopmentCardStep'
import { RolloverSprintIndicator } from './RolloverSprintIndicator'
import { StableTableBody } from './StableTableBody'
import { EditableFieldButton, EditTagsButton, WorkItemActions } from './WorkItemActions'
import { EffortBadge, WorkItemTypeIcon } from './WorkItemCardParts'
import { MissingValue, NotSet, SprintLabel, StateLabel } from './WorkItemFields'
import { WorkItemTitle } from './WorkItemTitle'
import { formatShortAge, TERTIARY_TEXT_COLOR, visuallyHiddenSx } from './developmentCardDisplay'
import {
  ASSIGNMENT_GROUP_META,
  describeHandoffTrail,
  DONE_EMPTY_NOTES,
  DONE_WINDOW_LABELS,
  DONE_WINDOW_SUMMARIES,
  getAssignmentCardStep,
  getHandoffTrail,
  type HandoffStage,
} from './myAssignmentsDisplay'
import { getEditableRowProps, useWorkItemEditing } from './workItemEditingContext'
import { revealPreviewToggles } from './workItemPreviewDisplay'
import { METER_TRACK_COLOR, stickyHeadCellSx, workItemTitleCellSx } from './workItemTableDisplay'

const NOT_RELOADING: ReadonlySet<string> = new Set()

const COLUMNS = [
  { label: 'Work item' },
  { label: 'State', width: 132 },
  { label: 'Effort', width: 80, align: 'right' as const },
  { label: 'Sprint', width: 176 },
  { label: 'Next move', width: '34%' },
]

const groupHeadCellSx: SxProps<Theme> = { p: 0, bgcolor: 'background.paper', textAlign: 'left', fontWeight: 400 }

const groupHeadSx: SxProps<Theme> = {
  display: 'flex',
  alignItems: 'center',
  gap: 1,
  minHeight: 36,
  px: 1,
  color: 'text.secondary',
  '& .assignment-group-name': { color: 'text.primary', fontWeight: 700 },
  '& .assignment-group-count': {
    minWidth: 20,
    height: 18,
    px: 0.75,
    borderRadius: 999,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    bgcolor: METER_TRACK_COLOR,
    fontSize: 11,
    fontWeight: 700,
    fontVariantNumeric: 'tabular-nums',
  },
  '& .assignment-group-effort': { color: TERTIARY_TEXT_COLOR, fontVariantNumeric: 'tabular-nums' },
}

const PIP_COLOR = 'var(--stratakit-color-border-neutral-base)'
const INFO_COLOR = 'var(--stratakit-color-bg-info-base)'

const trailSx: SxProps<Theme> = {
  display: 'flex',
  alignItems: 'center',
  flexWrap: 'wrap',
  gap: '2px',
  fontSize: 11,
  color: TERTIARY_TEXT_COLOR,
  '& .trail-stage': { display: 'inline-flex', alignItems: 'center', gap: '3px', whiteSpace: 'nowrap' },
  '& .trail-pip': {
    width: 12,
    height: 12,
    borderRadius: '50%',
    border: `1.5px solid ${PIP_COLOR}`,
    display: 'grid',
    placeItems: 'center',
    boxSizing: 'border-box',
  },
  // Drawn in CSS because the StrataKit Icon's own size and color rules outrank sx.
  '& .trail-stage[data-state="done"] .trail-pip::after': {
    content: '""',
    width: 3,
    height: 6,
    marginTop: '-1px',
    border: 'solid #fff',
    borderWidth: '0 1.5px 1.5px 0',
    transform: 'rotate(45deg)',
  },
  '& .trail-stage[data-state="done"] .trail-pip': { bgcolor: 'var(--stratakit-color-bg-positive-base)', borderColor: 'transparent' },
  '& .trail-stage[data-state="current"]': { color: 'text.primary', fontWeight: 600 },
  '& .trail-stage[data-state="current"] .trail-pip': {
    borderColor: INFO_COLOR,
    boxShadow: `inset 0 0 0 2px var(--stratakit-mui-palette-background-paper), inset 0 0 0 6px ${INFO_COLOR}`,
  },
  '& .trail-link': { width: 12, height: '1px', bgcolor: PIP_COLOR },
  '@media (forced-colors: active)': {
    '& .trail-stage[data-state="done"] .trail-pip': { bgcolor: 'Highlight', borderColor: 'Highlight' },
    '& .trail-stage[data-state="done"] .trail-pip::after': { borderColor: 'HighlightText' },
    '& .trail-stage[data-state="current"] .trail-pip': { borderColor: 'Highlight', boxShadow: 'none', bgcolor: 'Canvas', borderWidth: 3 },
  },
}

/** Developed, merged, tested, done: how far a handed-off item is. The state is also in text, so color is not the only cue. */
function HandoffTrail({ stages }: { stages: readonly HandoffStage[] }) {
  return (
    <Box role="img" aria-label={describeHandoffTrail(stages)} sx={trailSx}>
      {stages.map((stage, index) => (
        <Box key={stage.key} component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
          {index > 0 ? <span className="trail-link" /> : null}
          <span className="trail-stage" data-state={stage.state}>
            <span className="trail-pip" />
            {stage.label}
          </span>
        </Box>
      ))}
    </Box>
  )
}

type AssignmentRowViewProps = {
  row: AssignmentRow
  team: Pick<TeamProfile, 'orgName' | 'projectName'>
  currentIterationName: string | null
  sprint: BacklogSprint
  /** The inbox's pull requests that link to the item. */
  inboxPullRequests?: readonly TeamPullRequest[]
  /** The item is on the board and the viewer's: its fields can be changed and its pull requests acted on. */
  editable: boolean
  /** The group the row moves to at the next refresh, when an edit has changed where it belongs. */
  pendingMove?: AssignmentGroupKey
  /** What changed since the viewer last looked, and when; set together, as plain values so an unchanged row keeps its memo. */
  changeReason?: string
  changedAt?: string
  currentUserId?: string
  pullRequestActions?: AssignmentPullRequestActions
  reloadingPullRequests?: ReadonlySet<string>
}

const titleRowSx: SxProps<Theme> = {
  display: 'flex',
  alignItems: 'flex-start',
  gap: 1,
  '& > :not(.row-tools)': { minWidth: 0 },
  '& > .row-tools': { ml: 'auto', my: -0.5, flex: 'none', display: 'inline-flex' },
}

const CHANGE_ACCENT = 'var(--stratakit-color-border-accent-strong)'

// The edge is a hint; the line under the title says what changed, which also carries it in forced colors.
const changedTitleCellSx: SxProps<Theme> = { ...workItemTitleCellSx, boxShadow: `inset 3px 0 0 ${CHANGE_ACCENT}` }

const changeLineSx: SxProps<Theme> = {
  display: 'flex',
  alignItems: 'center',
  gap: 0.75,
  mt: 0.5,
  '& .change-dot': { width: 7, height: 7, borderRadius: '50%', flex: 'none', bgcolor: CHANGE_ACCENT },
  '& .change-reason': { color: 'var(--stratakit-color-text-accent-strong)', fontWeight: 700 },
  '& .change-when': { color: TERTIARY_TEXT_COLOR },
  '@media (forced-colors: active)': { '& .change-dot': { forcedColorAdjust: 'none', bgcolor: 'Highlight' } },
}

function ChangeLine({ reason, changedAt }: { reason: string; changedAt: string }) {
  const age = formatShortAge(changedAt)
  return (
    <Typography variant="caption-md" sx={changeLineSx}>
      <span className="change-dot" aria-hidden="true" />
      <Box component="span" sx={visuallyHiddenSx}>Changed since last seen: </Box>
      <span className="change-reason">{reason}</span>
      {age ? <span className="change-when">· {age === 'now' ? '<1h ago' : `${age} ago`}</span> : null}
    </Typography>
  )
}

const AssignmentRowView = memo(function AssignmentRowView({
  row,
  team,
  currentIterationName,
  sprint,
  inboxPullRequests,
  editable,
  pendingMove,
  changeReason,
  changedAt,
  currentUserId,
  pullRequestActions,
  reloadingPullRequests = NOT_RELOADING,
}: AssignmentRowViewProps) {
  const { item, openPullRequests, carriedOverFrom } = row
  const editing = useWorkItemEditing()
  const workItemUrl = item.workItemUrl ?? workItemUrlFor(team, item.id)
  const editableItem = useMemo(() => ({ ...item, workItemUrl }), [item, workItemUrl])
  const editableFields = editable ? getEditableFields(editableItem) : []
  const step = getAssignmentCardStep(row, currentIterationName)
  const trail = getHandoffTrail(row)
  const age = formatShortAge(item.recentActivityAt)
  const pullRequests = useMemo(() => getAssignmentPullRequests(openPullRequests, inboxPullRequests), [openPullRequests, inboxPullRequests])
  const repositories = new Set(pullRequests.map(({ summary }) => summary.repositoryName))
  const field = (name: EditableWorkItemField, children: ReactNode) => (
    editable ? <EditableFieldButton item={editableItem} field={name}>{children}</EditableFieldButton> : children
  )

  return (
    <TableRow data-assignment-id={item.id} data-handed-off={row.handedOff || undefined} {...(editable ? getEditableRowProps(editing, editableItem) : {})}>
      <TableCell sx={changeReason ? changedTitleCellSx : workItemTitleCellSx}>
        <Box sx={titleRowSx}>
          <WorkItemTitle
            item={editable ? editableItem : { id: item.id, title: item.title, tags: item.tags, workItemUrl }}
            icon={<WorkItemTypeIcon item={item} />}
            editableTags={editable}
            tagsAction={editable ? <EditTagsButton item={editableItem} /> : undefined}
          />
          {editable ? <Box className="row-tools"><WorkItemActions item={editableItem} /></Box> : null}
        </Box>
        {changeReason && changedAt ? <ChangeLine reason={changeReason} changedAt={changedAt} /> : null}
        {pendingMove ? (
          <Typography variant="caption-md" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.5, color: TERTIARY_TEXT_COLOR }}>
            <Icon href={svgInfo} alt="" />
            Moves to {ASSIGNMENT_GROUP_META[pendingMove].label} on refresh
          </Typography>
        ) : null}
      </TableCell>
      <TableCell>
        {field('state', <StateLabel state={item.state} />)}
        {age ? (
          <Typography variant="caption-md" sx={{ display: 'block', color: TERTIARY_TEXT_COLOR }}>
            {age === 'now' ? 'Updated just now' : `Updated ${age} ago`}
          </Typography>
        ) : null}
      </TableCell>
      <TableCell align="right">
        {field('effort', typeof item.effort === 'number'
          ? <EffortBadge effort={item.effort} />
          : editableFields.includes('effort') ? <MissingValue tip="Effort is not set yet." /> : <NotSet />)}
      </TableCell>
      <TableCell sx={{ whiteSpace: 'nowrap' }}>
        {field('iterationPath', <SprintLabel sprint={sprint} iterationPath={item.iterationPath} />)}
        {carriedOverFrom ? (
          <Typography variant="caption-md" sx={{ display: 'flex', alignItems: 'center', gap: 0.25, color: TERTIARY_TEXT_COLOR }}>
            <RolloverSprintIndicator />
            from {carriedOverFrom}
          </Typography>
        ) : null}
      </TableCell>
      <TableCell>
        <Box sx={{ display: 'grid', gap: 0.75, minWidth: 0 }}>
          {step ? <Box sx={{ '& > *': { mt: 0 } }}><DevelopmentCardStep step={step} /></Box> : null}
          {trail ? <HandoffTrail stages={trail} /> : null}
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
        </Box>
      </TableCell>
    </TableRow>
  )
})

/** How far back finished items go, and the state of the lookup that reaches the sprints the board does not hold. */
export type DoneWindowControl = {
  value: DoneWindow
  onChange: (value: DoneWindow) => void
  loading: boolean
  error: string | null
  onRetry: () => void
}

function DoneWindowMenu({ value, onChange }: { value: DoneWindow; onChange: (value: DoneWindow) => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const menuId = useId()

  return (
    <>
      <Button
        size="small"
        aria-label={`Done items shown: ${DONE_WINDOW_SUMMARIES[value]}. Change`}
        aria-haspopup="menu"
        aria-expanded={anchor ? true : undefined}
        aria-controls={anchor ? menuId : undefined}
        endIcon={<Icon href={svgChevronDown} />}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        {DONE_WINDOW_SUMMARIES[value]}
      </Button>
      <Menu id={menuId} anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)} slotProps={{ list: { 'aria-label': 'Show done items', dense: true } }}>
        {DONE_WINDOWS.map((choice) => (
          <MenuItem
            key={choice}
            role="menuitemradio"
            aria-checked={choice === value}
            selected={choice === value}
            onClick={() => {
              setAnchor(null)
              onChange(choice)
            }}
          >
            {DONE_WINDOW_LABELS[choice]}
          </MenuItem>
        ))}
      </Menu>
    </>
  )
}

function AssignmentGroupHeader({ group, collapsed, onToggle, done }: {
  group: AssignmentGroup
  collapsed: boolean
  onToggle: (key: AssignmentGroupKey) => void
  done?: DoneWindowControl
}) {
  const meta = ASSIGNMENT_GROUP_META[group.key]
  const count = group.rows.length
  const hidden = done?.value === 'none'

  return (
    <TableRow hover={false}>
      <TableCell component="th" scope="rowgroup" colSpan={COLUMNS.length} sx={groupHeadCellSx}>
        <Box sx={groupHeadSx}>
          <IconButton
            size="small"
            label={`${collapsed ? 'Expand' : 'Collapse'} ${meta.label}`}
            labelPlacement="right"
            aria-expanded={!collapsed}
            onClick={() => onToggle(group.key)}
          >
            <Icon href={svgChevronRight} style={{ transform: collapsed ? 'rotate(0deg)' : 'rotate(90deg)' }} />
          </IconButton>
          <Icon href={meta.iconHref} alt="" />
          <span className="assignment-group-name">{meta.label}</span>
          {hidden ? null : (
            <span className="assignment-group-count">
              <span aria-hidden="true">{count}</span>
              <Box component="span" sx={visuallyHiddenSx}>{count === 1 ? '1 item' : `${count} items`}</Box>
            </span>
          )}
          {done ? <DoneWindowMenu value={done.value} onChange={done.onChange} /> : null}
          {group.effort > 0 ? (
            <span className="assignment-group-effort">
              <span aria-hidden="true">Σ </span>
              {formatEffortPoints(group.effort)}
            </span>
          ) : null}
          <Tooltip title={meta.description}>
            <Box component="span" tabIndex={0} aria-label={`About ${meta.label}: ${meta.description}`} sx={{ display: 'inline-flex', color: TERTIARY_TEXT_COLOR }}>
              <Icon href={svgInfo} alt="" />
            </Box>
          </Tooltip>
        </Box>
      </TableCell>
    </TableRow>
  )
}

/** What sits under a Done group's rows: the lookup in progress, why it failed, or that there is nothing to list. */
function DoneStatusRow({ done, empty }: { done: DoneWindowControl; empty: boolean }) {
  if (done.value === 'none') {
    return null
  }

  if (done.error) {
    return (
      <TableRow hover={false}>
        <TableCell colSpan={COLUMNS.length} role="alert" sx={{ color: 'text.secondary' }}>
          Unable to look up finished items from the previous sprint: {done.error}{' '}
          <Button size="small" onClick={done.onRetry}>Retry</Button>
        </TableCell>
      </TableRow>
    )
  }

  if (done.loading) {
    return (
      <TableRow hover={false}>
        <TableCell colSpan={COLUMNS.length} role="status" sx={{ color: 'text.secondary' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <CircularProgress size={14} aria-hidden="true" />
            Looking up finished items from the previous sprint…
          </Box>
        </TableCell>
      </TableRow>
    )
  }

  return empty ? (
    <TableRow hover={false}>
      <TableCell colSpan={COLUMNS.length} sx={{ color: 'text.secondary' }}>{DONE_EMPTY_NOTES[done.value]}</TableCell>
    </TableRow>
  ) : null
}

/** The grouped, collapsible list of the viewer's items. */
export function AssignmentsTable({
  groups,
  team,
  currentIterationName,
  resolveSprint,
  allClear,
  done,
  filtering = false,
  inboxPullRequests,
  editableIds,
  pendingMoves,
  changes,
  currentUserId,
  pullRequestActions,
  reloadingPullRequests,
}: {
  groups: readonly AssignmentGroup[]
  team: Pick<TeamProfile, 'orgName' | 'projectName'>
  currentIterationName: string | null
  resolveSprint: BacklogSprintResolver
  /** Shown in an empty Your move, as good news rather than an empty list. */
  allClear?: string
  /** Puts the done window menu in the Done group, which then always shows so the menu can be reached. */
  done?: DoneWindowControl
  /** True while a quick filter narrows the rows, when an empty Done group has nothing to say. */
  filtering?: boolean
  /** The inbox's pull requests by the work items they link to. */
  inboxPullRequests?: ReadonlyMap<number, readonly TeamPullRequest[]>
  /** The items the viewer can edit and act on; the rest, such as items handed off, are read-only. */
  editableIds: ReadonlySet<number>
  /** The group each edited row moves to at the next refresh. */
  pendingMoves?: ReadonlyMap<number, AssignmentGroupKey>
  /** The rows that changed since the viewer last looked, by work item. */
  changes?: ReadonlyMap<number, AssignmentChange>
  currentUserId?: string
  pullRequestActions?: AssignmentPullRequestActions
  reloadingPullRequests?: ReadonlySet<string>
}) {
  // Remembered across visits and views: a group left collapsed, such as Done, stays collapsed until it is opened again.
  const [collapsed, setCollapsed] = useState<ReadonlySet<AssignmentGroupKey>>(() => loadAssignmentsCollapsedGroups(ASSIGNMENT_GROUP_KEYS))
  const toggle = (key: AssignmentGroupKey) => {
    const next = new Set(collapsed)
    if (!next.delete(key)) {
      next.add(key)
    }
    setCollapsed(next)
    saveAssignmentsCollapsedGroups(next)
  }

  return (
    <TableContainer
      component={Paper}
      variant="outlined"
      role="region"
      aria-label="My assignments table"
      tabIndex={0}
      sx={{ position: 'relative', flex: '1 1 auto', minHeight: 0, maxWidth: '100%', overflow: 'auto' }}
    >
      <Table size="small" stickyHeader sx={{ minWidth: 960, tableLayout: 'fixed' }}>
        <TableCell component="caption" sx={visuallyHiddenSx}>
          Work items assigned to you, or handed off by you, grouped, with their state, effort, sprint, and what has to happen next, including their pull requests.
        </TableCell>
        <colgroup>
          {COLUMNS.map((column) => <Box key={column.label} component="col" sx={column.width ? { width: column.width } : undefined} />)}
        </colgroup>
        <TableHead>
          <TableRow>
            {COLUMNS.map((column) => (
              <TableCell key={column.label} component="th" scope="col" align={column.align} sx={{ ...stickyHeadCellSx, fontWeight: 700 }}>
                {column.label}
              </TableCell>
            ))}
          </TableRow>
        </TableHead>
        {groups.map((group) => {
          const isCollapsed = collapsed.has(group.key)
          const isDoneGroup = group.key === 'done' || group.key === 'Done'
          const doneControl = isDoneGroup && !(filtering && group.rows.length === 0) ? done : undefined
          const clear = group.key === 'move' && group.rows.length === 0 && allClear
          if (group.rows.length === 0 && !clear && !doneControl) {
            return null
          }

          return (
            <TableBody key={group.key} component={StableTableBody} sx={revealPreviewToggles('& > tr')}>
              <AssignmentGroupHeader group={group} collapsed={isCollapsed} onToggle={toggle} done={doneControl} />
              {isCollapsed ? null : clear ? (
                <TableRow hover={false}>
                  <TableCell colSpan={COLUMNS.length} sx={{ color: 'text.secondary' }}>{allClear}</TableCell>
                </TableRow>
              ) : group.rows.map((row) => (
                <AssignmentRowView
                  key={row.item.id}
                  row={row}
                  team={team}
                  currentIterationName={currentIterationName}
                  sprint={resolveSprint(row.item.iterationPath)}
                  inboxPullRequests={inboxPullRequests?.get(row.item.id)}
                  editable={editableIds.has(row.item.id)}
                  pendingMove={pendingMoves?.get(row.item.id)}
                  changeReason={changes?.get(row.item.id)?.reason}
                  changedAt={changes?.get(row.item.id)?.changedAt}
                  currentUserId={currentUserId}
                  pullRequestActions={pullRequestActions}
                  reloadingPullRequests={reloadingPullRequests}
                />
              ))}
              {isCollapsed || !doneControl ? null : <DoneStatusRow done={doneControl} empty={group.rows.length === 0} />}
            </TableBody>
          )
        })}
      </Table>
    </TableContainer>
  )
}
