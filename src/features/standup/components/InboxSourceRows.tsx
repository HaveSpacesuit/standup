import { Fragment, memo, useMemo, useState } from 'react'
import { Box, Button, Link, ListItemIcon, ListItemText, MenuItem, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgPlay from '@stratakit/icons/play.svg'
import svgWindowPopout from '@stratakit/icons/window-popout.svg'
import { pipelineDefinitionUrl } from '../../../ado/pipelineRunsApi'
import type { TriageItem } from '../../../ado/types'
import { workItemUrlFor } from '../../../ado/workItemPatch'
import { getTestAlertDetails, type InboxEntry, type InboxPipelineRun, type InboxQueryItem, type InboxSprint, type InboxTestAlert } from '../utils/inboxEntries'
import { summarizeSprintForecast } from '../utils/sprintForecast'
import { formatEffortPoints } from '../utils/sprintEffortTotals'
import { TEST_HEALTH_STATUS_LABELS, testPipelineShortName, testRunUrl, type TestHealthStatus } from '../utils/testHealth'
import { testStageLabel } from '../utils/testPipelines'
import { getTriageTitleTags } from '../utils/triageDisplay'
import { formatTriageWhen, getTriageEntry } from '../utils/triageInbox'
import { InboxRow, type InboxHideAction } from './InboxSection'
import { HealthSparkline } from './TestHealthStrip'
import { EditTagsButton, WorkItemActions } from './WorkItemActions'
import { WorkItemTypeIcon } from './WorkItemCardParts'
import { StateLabel } from './WorkItemFields'
import { WorkItemTitle } from './WorkItemTitle'
import { TERTIARY_TEXT_COLOR, formatShortAge, getToneColor } from './developmentCardDisplay'
import { TEST_HEALTH_STATUS_PRESENTATION } from './testHealthPresentation'
import { getEditableRowProps, useWorkItemEditing } from './workItemEditingContext'
import { workItemTitleCellSx } from './workItemTableDisplay'

const metaSx = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, color: TERTIARY_TEXT_COLOR } as const

/** How many recovery ideas the sprint row lists before "Show more". */
const SPRINT_IDEA_PREVIEW = 3

const openInNewTab = (href: string, label: string, close: () => void) => (
  <MenuItem key={href} component="a" href={href} target="_blank" rel="noopener noreferrer" onClick={close}>
    <ListItemIcon><Icon href={svgWindowPopout} /></ListItemIcon>
    <ListItemText>{label}</ListItemText>
  </MenuItem>
)

/** An item new in the triage queue: the same title, tags and edit buttons as Triage, and when it arrived. */
export const InboxTriageRow = memo(function InboxTriageRow({ entry, onHide }: {
  entry: InboxEntry<TriageItem>
  onHide: (entry: InboxEntry<TriageItem>, action: InboxHideAction) => void
}) {
  const item = entry.value
  const editing = useWorkItemEditing()
  const canEdit = editing?.editor.canEdit(item) ?? false
  const arrived = getTriageEntry(item)

  return (
    <InboxRow
      itemLabel={`work item ${item.id}`}
      data-inbox-key={entry.key}
      onHide={(action) => onHide(entry, action)}
      menuItems={(close) => [openInNewTab(item.workItemUrl, 'Open in a new tab', close)]}
      rowProps={canEdit ? getEditableRowProps(editing, item) : undefined}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, ...workItemTitleCellSx, '& > :not(.row-tools)': { minWidth: 0 }, '& > .row-tools': { ml: 'auto', my: -0.5, flex: 'none', display: 'inline-flex' } }}>
        <WorkItemTitle
          item={{ ...item, tags: getTriageTitleTags(item) }}
          icon={<WorkItemTypeIcon item={item} />}
          editableTags={canEdit}
          tagsAction={canEdit ? <EditTagsButton item={item} /> : undefined}
        />
        {canEdit ? <Box className="row-tools"><WorkItemActions item={item} /></Box> : null}
      </Box>
      <Typography component="div" variant="body-sm" sx={metaSx}>
        <StateLabel state={item.state} />
        {arrived ? <><span aria-hidden="true">·</span><span>{`Arrived ${formatTriageWhen(arrived.at)}`}</span></> : null}
      </Typography>
    </InboxRow>
  )
})

/** A watched pipeline whose latest run failed: which one, when, and a link to the run. */
export const InboxPipelineRow = memo(function InboxPipelineRow({ entry, onHide }: {
  entry: InboxEntry<InboxPipelineRun>
  onHide: (entry: InboxEntry<InboxPipelineRun>, action: InboxHideAction) => void
}) {
  const { watch, run } = entry.value
  const name = watch.shortName ?? watch.name
  const age = formatShortAge(new Date(run.finished).toISOString())

  return (
    <InboxRow
      itemLabel={`pipeline ${name}`}
      data-inbox-key={entry.key}
      onHide={(action) => onHide(entry, action)}
      menuItems={(close) => [openInNewTab(pipelineDefinitionUrl(watch), 'Open the pipeline in a new tab', close)]}
    >
      <Box sx={{ minWidth: 0 }}>
        <Typography component="div" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{name}</Typography>
        <Typography component="div" variant="body-sm" sx={{ ...metaSx, color: 'text.secondary', overflowWrap: 'anywhere' }}>
          <Box component="span" sx={{ color: getToneColor('critical'), fontWeight: 600 }}>Failed</Box>
          <span>{run.name}</span>
          {age ? <span>{age === 'now' ? 'just now' : `${age} ago`}</span> : null}
        </Typography>
      </Box>
      <Box sx={{ ml: -1.5 }}>
        <Button
          size="small"
          variant="text"
          startIcon={<Icon href={svgPlay} />}
          href={run.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open the failed run of ${name} in a new tab`}
          sx={{ whiteSpace: 'nowrap' }}
        >
          Open run
        </Button>
      </Box>
    </InboxRow>
  )
})

function TestStatusChip({ status }: { status: TestHealthStatus }) {
  const presentation = TEST_HEALTH_STATUS_PRESENTATION[status]
  return (
    <Box
      component="span"
      data-status={status}
      style={presentation.chip}
      sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, height: 20, p: '0 7px 0 5px', borderRadius: 999, border: '1px solid transparent', fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' }}
    >
      <Icon href={presentation.icon} style={{ width: 12, height: 12, color: presentation.iconColor }} />
      {TEST_HEALTH_STATUS_LABELS[status]}
    </Box>
  )
}

/** A test pipeline whose latest run stands out: its status on Tests, what is off about the run, the last three weeks, and a link to the run. */
export const InboxTestRow = memo(function InboxTestRow({ entry, onHide }: {
  entry: InboxEntry<InboxTestAlert>
  onHide: (entry: InboxEntry<InboxTestAlert>, action: InboxHideAction) => void
}) {
  const { pipeline, health, axis } = entry.value
  const name = testPipelineShortName(pipeline)
  const age = formatShortAge(health.latest.date)
  const details = getTestAlertDetails(health)
  if (health.status !== 'stale' && age) details.push(age === 'now' ? 'Ran just now' : `Ran ${age} ago`)

  return (
    <InboxRow
      itemLabel={`test pipeline ${name}`}
      data-inbox-key={entry.key}
      onHide={(action) => onHide(entry, action)}
      menuItems={(close) => [openInNewTab(pipelineDefinitionUrl(pipeline), 'Open the pipeline in a new tab', close)]}
    >
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1, rowGap: 0.25 }}>
          <Typography component="span" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{name}</Typography>
          <Typography component="span" variant="body-sm" sx={{ color: TERTIARY_TEXT_COLOR, overflowWrap: 'anywhere' }}>{testStageLabel(pipeline.stageName)}</Typography>
          <TestStatusChip status={health.status} />
        </Box>
        <Typography component="div" variant="body-sm" sx={{ ...metaSx, color: 'text.secondary', overflowWrap: 'anywhere' }}>
          {details.map((detail, index) => (
            <Fragment key={detail}>
              {index > 0 ? <span aria-hidden="true">·</span> : null}
              <span>{detail}</span>
            </Fragment>
          ))}
        </Typography>
      </Box>
      <Box sx={{ width: 'min(100%, 260px)' }}>
        <HealthSparkline health={health} axis={axis} />
      </Box>
      <Box sx={{ ml: -1.5 }}>
        <Button
          size="small"
          variant="text"
          startIcon={<Icon href={svgPlay} />}
          href={testRunUrl(pipeline, health.latest.runId)}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open the ${health.status === 'stale' ? 'last' : 'latest'} test run of ${name} in a new tab`}
          sx={{ whiteSpace: 'nowrap' }}
        >
          {health.status === 'stale' ? 'Open last run' : 'Open run'}
        </Button>
      </Box>
    </InboxRow>
  )
})

/** The sprint forecast and its recovery ideas, each a link to its work item; the first few show, and the rest open on request. */
export const InboxSprintRow = memo(function InboxSprintRow({ entry, team, onHide }: {
  entry: InboxEntry<InboxSprint>
  team: { orgName: string; projectName: string }
  onHide: (entry: InboxEntry<InboxSprint>, action: InboxHideAction) => void
}) {
  const { name, forecast, ideas } = entry.value
  const [expanded, setExpanded] = useState(false)
  const { label, tone } = summarizeSprintForecast(forecast)
  const { current } = forecast
  const hiddenIdeas = ideas.length - SPRINT_IDEA_PREVIEW
  const shown = expanded ? ideas : ideas.slice(0, SPRINT_IDEA_PREVIEW)

  return (
    <InboxRow
      itemLabel={name ? `sprint ${name}` : 'the sprint'}
      data-inbox-key={entry.key}
      onHide={(action) => onHide(entry, action)}
    >
      <Box sx={{ minWidth: 0 }}>
        <Typography component="div" sx={{ fontWeight: 600, color: getToneColor(tone) }}>
          {name ? `${name} · ${label}` : label}
        </Typography>
        <Typography component="div" variant="body-sm" sx={{ color: 'text.secondary' }}>
          {`${formatEffortPoints(current.complete)} of ${formatEffortPoints(current.total)} done · ${formatEffortPoints(current.notStarted)} not started`}
        </Typography>
      </Box>
      {ideas.length > 0 ? (
        <Box component="ul" aria-label="Recovery ideas" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 0.5 }}>
          {shown.map((idea) => (
            <Typography key={idea.key} component="li" variant="body-sm" sx={{ overflowWrap: 'anywhere' }}>
              <Link href={workItemUrlFor(team, idea.itemId)} target="_blank" rel="noopener noreferrer" underline="hover">
                {`${idea.itemId} ${idea.title}`}
              </Link>
              <Box component="span" sx={{ color: 'text.secondary' }}>{` · ${idea.text}`}</Box>
            </Typography>
          ))}
          {hiddenIdeas > 0 ? (
            <li>
              <Button size="small" variant="text" aria-expanded={expanded} onClick={() => setExpanded((current) => !current)} sx={{ ml: -1 }}>
                {expanded ? 'Show fewer ideas' : `Show ${hiddenIdeas} more ${hiddenIdeas === 1 ? 'idea' : 'ideas'}`}
              </Button>
            </li>
          ) : null}
        </Box>
      ) : null}
    </InboxRow>
  )
})

/** An item that entered a pinned query since it was last seen: the same title, tags and edit buttons as Queries, and which queries. */
export const InboxQueryRow = memo(function InboxQueryRow({ entry, team, onHide }: {
  entry: InboxEntry<InboxQueryItem>
  team: { orgName: string; projectName: string }
  onHide: (entry: InboxEntry<InboxQueryItem>, action: InboxHideAction) => void
}) {
  const { item, queryNames } = entry.value
  const editing = useWorkItemEditing()
  const workItemUrl = item.workItemUrl ?? workItemUrlFor(team, item.id)
  const editableItem = useMemo(() => ({ ...item, workItemUrl }), [item, workItemUrl])
  const canEdit = editing?.editor.canEdit(editableItem) ?? false

  return (
    <InboxRow
      itemLabel={`work item ${item.id}`}
      data-inbox-key={entry.key}
      onHide={(action) => onHide(entry, action)}
      menuItems={(close) => [openInNewTab(workItemUrl, 'Open in a new tab', close)]}
      rowProps={canEdit ? getEditableRowProps(editing, editableItem) : undefined}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, ...workItemTitleCellSx, '& > :not(.row-tools)': { minWidth: 0 }, '& > .row-tools': { ml: 'auto', my: -0.5, flex: 'none', display: 'inline-flex' } }}>
        <WorkItemTitle
          item={canEdit ? editableItem : { id: item.id, title: item.title, tags: item.tags, workItemUrl }}
          icon={<WorkItemTypeIcon item={item} />}
          editableTags={canEdit}
          tagsAction={canEdit ? <EditTagsButton item={editableItem} /> : undefined}
        />
        {canEdit ? <Box className="row-tools"><WorkItemActions item={editableItem} /></Box> : null}
      </Box>
      <Typography component="div" variant="body-sm" sx={{ ...metaSx, overflowWrap: 'anywhere' }}>
        <StateLabel state={item.state} />
        <span aria-hidden="true">·</span>
        <span>{`New in ${queryNames.join(', ')}`}</span>
      </Typography>
    </InboxRow>
  )
})
