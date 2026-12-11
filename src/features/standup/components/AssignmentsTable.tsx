import { memo, useState } from 'react'
import { Box, IconButton, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material'
import type { SxProps, Theme } from '@mui/material/styles'
import { Icon } from '@stratakit/mui'
import svgChevronRight from '@stratakit/icons/chevron-right.svg'
import svgInfo from '@stratakit/icons/info.svg'
import type { TeamProfile } from '../../../appSettings'
import { workItemUrlFor } from '../../../ado/workItemPatch'
import { formatEffortPoints } from '../utils/sprintEffortTotals'
import type { BacklogSprint, BacklogSprintResolver } from '../utils/backlogSprint'
import type { AssignmentGroup, AssignmentGroupKey, AssignmentRow } from '../utils/myAssignments'
import { AppTooltip as Tooltip } from './AppTooltip'
import { DevelopmentCardStep } from './DevelopmentCardStep'
import { DevelopmentPullRequestRow } from './DevelopmentPullRequestRow'
import { RolloverSprintIndicator } from './RolloverSprintIndicator'
import { StableTableBody } from './StableTableBody'
import { EffortBadge, WorkItemTypeIcon } from './WorkItemCardParts'
import { NotSet, SprintLabel, StateLabel } from './WorkItemFields'
import { WorkItemTitle } from './WorkItemTitle'
import { formatShortAge, TERTIARY_TEXT_COLOR, visuallyHiddenSx } from './developmentCardDisplay'
import { ASSIGNMENT_GROUP_META, getAssignmentCardStep } from './myAssignmentsDisplay'
import { METER_TRACK_COLOR, stickyHeadCellSx, workItemTitleCellSx } from './workItemTableDisplay'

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

type AssignmentRowViewProps = {
  row: AssignmentRow
  team: Pick<TeamProfile, 'orgName' | 'projectName'>
  currentIterationName: string | null
  sprint: BacklogSprint
}

const AssignmentRowView = memo(function AssignmentRowView({ row, team, currentIterationName, sprint }: AssignmentRowViewProps) {
  const { item, openPullRequests, carriedOverFrom } = row
  const step = getAssignmentCardStep(row, currentIterationName)
  const age = formatShortAge(item.recentActivityAt)
  const repositories = new Set(openPullRequests.map((pullRequest) => pullRequest.repositoryName))

  return (
    <TableRow data-assignment-id={item.id}>
      <TableCell sx={workItemTitleCellSx}>
        <WorkItemTitle
          item={{ id: item.id, title: item.title, tags: item.tags, workItemUrl: item.workItemUrl ?? workItemUrlFor(team, item.id) }}
          icon={<WorkItemTypeIcon item={item} />}
        />
      </TableCell>
      <TableCell>
        <StateLabel state={item.state} />
        {age ? (
          <Typography variant="caption-md" sx={{ display: 'block', color: TERTIARY_TEXT_COLOR }}>
            {age === 'now' ? 'Updated just now' : `Updated ${age} ago`}
          </Typography>
        ) : null}
      </TableCell>
      <TableCell align="right">
        {typeof item.effort === 'number' ? <EffortBadge effort={item.effort} /> : <NotSet />}
      </TableCell>
      <TableCell sx={{ whiteSpace: 'nowrap' }}>
        <SprintLabel sprint={sprint} iterationPath={item.iterationPath} />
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
          {openPullRequests.map((pullRequest) => (
            <DevelopmentPullRequestRow key={pullRequest.id} pullRequest={pullRequest} showRepository={repositories.size > 1} />
          ))}
        </Box>
      </TableCell>
    </TableRow>
  )
})

function AssignmentGroupHeader({ group, collapsed, onToggle }: {
  group: AssignmentGroup
  collapsed: boolean
  onToggle: (key: AssignmentGroupKey) => void
}) {
  const meta = ASSIGNMENT_GROUP_META[group.key]
  const count = group.rows.length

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
          <span className="assignment-group-count">
            <span aria-hidden="true">{count}</span>
            <Box component="span" sx={visuallyHiddenSx}>{count === 1 ? '1 item' : `${count} items`}</Box>
          </span>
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

/** The grouped, collapsible list of the viewer's items. */
export function AssignmentsTable({ groups, team, currentIterationName, resolveSprint, allClear }: {
  groups: readonly AssignmentGroup[]
  team: Pick<TeamProfile, 'orgName' | 'projectName'>
  currentIterationName: string | null
  resolveSprint: BacklogSprintResolver
  /** Shown in an empty Your move, as good news rather than an empty list. */
  allClear?: string
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<AssignmentGroupKey>>(() => new Set())
  const toggle = (key: AssignmentGroupKey) => setCollapsed((current) => {
    const next = new Set(current)
    if (!next.delete(key)) {
      next.add(key)
    }
    return next
  })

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
          Work items assigned to you, grouped, with their state, effort, sprint, and what has to happen next, including their pull requests.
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
          const clear = group.key === 'move' && group.rows.length === 0 && allClear
          if (group.rows.length === 0 && !clear) {
            return null
          }

          return (
            <TableBody key={group.key} component={StableTableBody}>
              <AssignmentGroupHeader group={group} collapsed={isCollapsed} onToggle={toggle} />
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
                />
              ))}
            </TableBody>
          )
        })}
      </Table>
    </TableContainer>
  )
}
