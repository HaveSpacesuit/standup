import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgDismiss from '@stratakit/icons/dismiss.svg'
import svgWindowPopout from '@stratakit/icons/window-popout.svg'
import type { TeamIterationOption } from '../../../ado/types'
import { patchWorkItem } from '../../../ado/workItemPatch'
import { WORK_ITEM_FIELD_LABELS, type EditableWorkItemField } from '../../../ado/workItemUpdateApi'
import { useWorkItemPreview, type WorkItemPreviewSource } from '../hooks/useWorkItemPreview'
import { createBacklogSprintResolver, type BacklogSprintResolver } from '../utils/backlogSprint'
import { formatEffortPoints } from '../utils/sprintEffortTotals'
import { getEditableFields } from '../utils/workItemEditing'
import { visuallyHiddenSx } from './developmentCardDisplay'
import { TriageTypeIcon } from './TriageFields'
import { EditableFieldButton, WorkItemActions } from './WorkItemActions'
import type { WorkItemDetailsItem } from './workItemDetailsContext'
import { useWorkItemEditing, useWorkItemEditOptions } from './workItemEditingContext'
import { ImpactBars, NotSet, PersonLabel, SeverityChip, SprintLabel, StateLabel } from './WorkItemFields'
import { previewHeadSx } from './workItemPreviewDisplay'
import { WorkItemPreviewDetails } from './WorkItemPreviewPanel'

const NO_ITERATIONS: readonly TeamIterationOption[] = []

type FactField = Exclude<EditableWorkItemField, 'title'>
const isFactField = (field: EditableWorkItemField): field is FactField => field !== 'title'

// The panels beside the Backlog and Triage lists say "Assigned", where the editors say "Assigned to".
const FACT_LABELS: Partial<Record<FactField, string>> = { assignedTo: 'Assigned' }

function FactValue({ field, item, resolveSprint }: { field: FactField; item: WorkItemDetailsItem; resolveSprint: BacklogSprintResolver }): ReactNode {
  switch (field) {
    case 'state':
      return <StateLabel state={item.state} />
    case 'assignedTo':
      return <PersonLabel person={item.assignedTo} emptyLabel="Unassigned" />
    case 'iterationPath':
      return <SprintLabel sprint={resolveSprint(item.iterationPath)} iterationPath={item.iterationPath} />
    case 'effort':
      return item.effort === undefined ? <NotSet /> : formatEffortPoints(item.effort)
    case 'severity':
      return item.severity === undefined ? <NotSet /> : <SeverityChip severity={item.severity} unsetTip="Severity is not set yet." />
    case 'priority':
      return item.priority === undefined
        ? <NotSet />
        : <ImpactBars priority={item.priority} detail="The Priority field" missingTip="Impact (the Priority field) is not set yet." />
    case 'tags':
      return item.tags?.length ? item.tags.join(', ') : <NotSet />
  }
}

/** The item's fields, in the order its menu lists them, each a button that opens its editor when the item can be edited. */
function Facts({ item, resolveSprint }: { item: WorkItemDetailsItem; resolveSprint: BacklogSprintResolver }) {
  return (
    <div className="facts">
      {getEditableFields(item).filter(isFactField).map((field) => (
        <span key={field}>
          <span className="label">{FACT_LABELS[field] ?? WORK_ITEM_FIELD_LABELS[field]}</span>
          <EditableFieldButton item={item} field={field}>
            <FactValue field={field} item={item} resolveSprint={resolveSprint} />
          </EditableFieldButton>
        </span>
      ))}
    </div>
  )
}

/**
 * One work item in a dialog: its type, id, title and fields over its description, comments and links. Where the page
 * has a WorkItemEditingProvider, the fields edit in place and Reload and More work as on its cards; elsewhere it is
 * read-only. The dialog keeps its own copy of the item, which follows every change to the item as it saves, since the
 * list it came from may drop the item once an edit moves it.
 */
export function WorkItemDetailsDialog({ item: initialItem, source, onClose }: {
  item: WorkItemDetailsItem
  source: WorkItemPreviewSource
  onClose: () => void
}) {
  const headingId = useId()
  const editing = useWorkItemEditing()
  const iterations = useWorkItemEditOptions()?.iterations ?? NO_ITERATIONS
  const resolveSprint = useMemo(() => createBacklogSprintResolver(iterations), [iterations])
  const [item, setItem] = useState(initialItem)
  useEffect(
    () => source.subscribeFields?.(initialItem.id, (patch) => setItem((current) => patchWorkItem(current, patch))),
    [source, initialItem.id],
  )
  const load = useWorkItemPreview(source, item.id)
  const type = item.workItemType || 'Work item'
  const busy = editing?.editor.isBusy(item) ?? false

  return (
    <Dialog
      open
      onClose={onClose}
      fullWidth
      maxWidth="md"
      aria-labelledby={headingId}
      slotProps={{ paper: { 'aria-busy': busy || undefined } }}
    >
      <Box sx={{ ...previewHeadSx, px: 6, py: 3 }}>
        <div className="top">
          <TriageTypeIcon item={{ workItemType: type, workItemIconUrl: item.workItemIconUrl }} />
          <span className="id">{item.id}</span>
          <span>{type}</span>
          <span className="spacer" />
          <WorkItemActions item={item} />
          <IconButton autoFocus nativeButton label="Close preview" onClick={onClose}>
            <Icon href={svgDismiss} />
          </IconButton>
        </div>
        <DialogTitle id={headingId} render={<h2 />} sx={{ p: 0, overflowWrap: 'anywhere' }}>
          <Box component="span" sx={visuallyHiddenSx}>{type} {item.id}: </Box>
          {item.title}
        </DialogTitle>
        <Facts item={item} resolveSprint={resolveSprint} />
      </Box>
      <DialogContent sx={{ overscrollBehavior: 'contain' }}>
        <WorkItemPreviewDetails
          item={{ workItemType: item.workItemType ?? '', workItemUrl: item.workItemUrl }}
          editItem={item}
          load={load}
          images={source.images}
        />
      </DialogContent>
      <DialogActions>
        <Button href={item.workItemUrl} target="_blank" rel="noopener noreferrer" startIcon={<Icon href={svgWindowPopout} />}>
          Open in Azure DevOps
        </Button>
        <Button onClick={onClose}>Close</Button>
      </DialogActions>
    </Dialog>
  )
}
