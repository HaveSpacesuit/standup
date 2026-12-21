import { Fragment, memo, useMemo, useState } from 'react'
import { Box, Button, IconButton, Link, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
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
import type { EditableWorkItem } from '../utils/workItemEditing'
import { formatTriageWhen, getTriageEntry } from '../utils/triageInbox'
import { InboxRow, type InboxHideAction, type InboxRowRefresh } from './InboxSection'
import { HealthSparkline } from './TestHealthStrip'
import { WorkItemTypeIcon } from './WorkItemCardParts'
import { StateLabel } from './WorkItemFields'
import { WorkItemTitle } from './WorkItemTitle'
import { TERTIARY_TEXT_COLOR, formatShortAge, getToneColor } from './developmentCardDisplay'
import { TEST_HEALTH_STATUS_PRESENTATION } from './testHealthPresentation'
import { useWorkItemEditing } from './workItemEditingContext'
import { workItemTitleCellSx } from './workItemTableDisplay'

const metaSx = { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1, color: TERTIARY_TEXT_COLOR } as const

/** How many recovery ideas the sprint row lists before "Show more". */
const SPRINT_IDEA_PREVIEW = 3

/** An icon button that opens a run in a new tab, the quick action of a pipeline or test row. */
function OpenRunButton({ href, label }: { href: string; label: string }) {
  return (
    <IconButton size="small" label={label} component="a" href={href} target="_blank" rel="noopener noreferrer">
      <Icon href={svgWindowPopout} />
    </IconButton>
  )
}

/** Refresh for a work item row: reads the item again from Azure DevOps, and every list showing it takes the update. */
function useWorkItemRefresh(item: EditableWorkItem): InboxRowRefresh {
  const editing = useWorkItemEditing()
  return {
    busy: editing?.editor.isBusy(item) ?? false,
    onRefresh: () => void editing?.editor.reload(item),
  }
}

/** An item new in the triage queue: its title and tags as on Triage, and when it arrived. */
export const InboxTriageRow = memo(function InboxTriageRow({ entry, onHide }: {
  entry: InboxEntry<TriageItem>
  onHide: (entry: InboxEntry<TriageItem>, action: InboxHideAction) => void
}) {
  const item = entry.value
  const refresh = useWorkItemRefresh(item)
  const arrived = getTriageEntry(item)

  return (
    <InboxRow
      itemLabel={`work item ${item.id}`}
      data-inbox-key={entry.key}
      onHide={(action) => onHide(entry, action)}
      refresh={refresh}
    >
      <Box sx={{ ...workItemTitleCellSx, minWidth: 0 }}>
        <WorkItemTitle
          item={{ id: item.id, title: item.title, tags: getTriageTitleTags(item), workItemUrl: item.workItemUrl }}
          icon={<WorkItemTypeIcon item={item} />}
        />
      </Box>
      <Typography component="div" variant="body-sm" sx={metaSx}>
        <StateLabel state={item.state} />
        {arrived ? <><span aria-hidden="true">·</span><span>{`Arrived ${formatTriageWhen(arrived.at)}`}</span></> : null}
      </Typography>
    </InboxRow>
  )
})

/** A watched pipeline whose latest run failed: which one, when, and a link to the run. */
export const InboxPipelineRow = memo(function InboxPipelineRow({ entry, refresh, onHide }: {
  entry: InboxEntry<InboxPipelineRun>
  /** Pipelines are read together, so refreshing one reads them all. */
  refresh: InboxRowRefresh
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
      refresh={refresh}
      quickAction={<OpenRunButton href={run.url} label={`Open the failed run of ${name} in a new tab`} />}
    >
      <Box sx={{ minWidth: 0 }}>
        <Link href={pipelineDefinitionUrl(watch)} target="_blank" rel="noopener noreferrer" underline="hover" color="inherit" sx={{ display: 'block', fontWeight: 600, overflowWrap: 'anywhere' }}>{name}</Link>
        <Typography component="div" variant="body-sm" sx={{ ...metaSx, color: 'text.secondary', overflowWrap: 'anywhere' }}>
          <Box component="span" sx={{ color: getToneColor('critical'), fontWeight: 600 }}>Failed</Box>
          <span>{run.name}</span>
          {age ? <span>{age === 'now' ? 'just now' : `${age} ago`}</span> : null}
        </Typography>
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
export const InboxTestRow = memo(function InboxTestRow({ entry, refresh, onHide }: {
  entry: InboxEntry<InboxTestAlert>
  /** Test pipelines are read together, so refreshing one reads them all. */
  refresh: InboxRowRefresh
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
      refresh={refresh}
      quickAction={(
        <OpenRunButton
          href={testRunUrl(pipeline, health.latest.runId)}
          label={`Open the ${health.status === 'stale' ? 'last' : 'latest'} test run of ${name} in a new tab`}
        />
      )}
    >
      <Box sx={{ minWidth: 0 }}>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', columnGap: 1, rowGap: 0.25 }}>
          <Link href={pipelineDefinitionUrl(pipeline)} target="_blank" rel="noopener noreferrer" underline="hover" color="inherit" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>{name}</Link>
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
    </InboxRow>
  )
})

/** The sprint forecast and its recovery ideas, each a link to its work item; the first few show, and the rest open on request. */
export const InboxSprintRow = memo(function InboxSprintRow({ entry, team, refresh, onHide }: {
  entry: InboxEntry<InboxSprint>
  team: { orgName: string; projectName: string }
  /** The forecast comes from the team's board, so refreshing it reads the board again. */
  refresh: InboxRowRefresh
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
      refresh={refresh}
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

/** An item that entered a pinned query since it was last seen: its title and tags as on Queries, and which queries. */
export const InboxQueryRow = memo(function InboxQueryRow({ entry, team, onHide }: {
  entry: InboxEntry<InboxQueryItem>
  team: { orgName: string; projectName: string }
  onHide: (entry: InboxEntry<InboxQueryItem>, action: InboxHideAction) => void
}) {
  const { item, queryNames } = entry.value
  const workItemUrl = item.workItemUrl ?? workItemUrlFor(team, item.id)
  const reloadable = useMemo(() => ({ ...item, workItemUrl }), [item, workItemUrl])
  const refresh = useWorkItemRefresh(reloadable)

  return (
    <InboxRow
      itemLabel={`work item ${item.id}`}
      data-inbox-key={entry.key}
      onHide={(action) => onHide(entry, action)}
      refresh={refresh}
    >
      <Box sx={{ ...workItemTitleCellSx, minWidth: 0 }}>
        <WorkItemTitle item={{ id: item.id, title: item.title, tags: item.tags, workItemUrl }} icon={<WorkItemTypeIcon item={item} />} />
      </Box>
      <Typography component="div" variant="body-sm" sx={{ ...metaSx, overflowWrap: 'anywhere' }}>
        <StateLabel state={item.state} />
        <span aria-hidden="true">·</span>
        <span>{`New in ${queryNames.join(', ')}`}</span>
      </Typography>
    </InboxRow>
  )
})
