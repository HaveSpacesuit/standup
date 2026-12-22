import { Alert, Box, Button, IconButton, Radio, Typography } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgAdd from '@stratakit/icons/add.svg'
import svgCheckmark from '@stratakit/icons/checkmark.svg'
import svgFlag from '@stratakit/icons/flag.svg'
import svgInfo from '@stratakit/icons/info.svg'
import svgStatusWarning from '@stratakit/icons/status-warning.svg'
import svgVisibilityShow from '@stratakit/icons/visibility-show.svg'
import { useEffect, useId, useRef, useState } from 'react'
import type { IdentityRef } from '../../../ado/identity'
import type { WorkItemSummary } from '../../../ado/types'
import type { QuickAssignController } from '../hooks/useQuickAssign'
import type { QuickAssignAdvice } from '../utils/quickAssignAdvice'
import { EffortBadge, WorkItemTypeIcon } from './WorkItemCardParts'
import { visuallyHiddenSx } from './developmentCardDisplay'
import { AttentionTags } from './AttentionTags'
import { matchingAttentionTags } from '../utils/attentionTags'
import { AppTooltip } from './AppTooltip'
import { getItemKey } from '../utils/workItemEditing'
import { WorkItemDetailsDialog } from './WorkItemDetailsDialog'
import type { WorkItemDetailsItem } from './workItemDetailsContext'
import { RecoveryChip } from './SprintRecoveryParts'

const isSameDeveloper = (a: IdentityRef, b: IdentityRef) => a.uniqueName ? a.uniqueName === b.uniqueName : a.displayName === b.displayName

/** Priority and whether the item keeps this person at or under an even share; only the sprint's own unassigned items have a fit. */
function AdviceChips({ item, advice }: { item: WorkItemSummary; advice: QuickAssignAdvice }) {
  const fits = advice.fits.get(item.id)
  const priority = item.priority === 1 || item.priority === 2 ? item.priority : null
  if (priority === null && fits === undefined) return null
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexWrap: 'wrap', gap: 0.5, ml: 0.75, verticalAlign: 'middle' }}>
      {priority !== null ? <RecoveryChip tone={priority === 1 ? 'attention' : 'neutral'}>Priority {priority}</RecoveryChip> : null}
      {fits === true ? <RecoveryChip tone="positive" iconHref={svgCheckmark}>Fits</RecoveryChip> : null}
      {fits === false ? <RecoveryChip tone="attention" iconHref={svgStatusWarning}>Wouldn’t fit</RecoveryChip> : null}
    </Box>
  )
}

export function QuickAssignCell({ developer, memberKey, controller }: { developer: IdentityRef; memberKey?: string; controller: QuickAssignController }) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const picker = useRef<HTMLElement>(null)
  const wasOpen = useRef(false)
  const hadPreview = useRef(false)
  const [selected, setSelected] = useState<number | null>(null)
  // A copy of the item as it was when previewed: editing it in the dialog can take it out of the queue, and the dialog stays.
  const [preview, setPreview] = useState<WorkItemDetailsItem | null>(null)
  const open = controller.developer !== null && isSameDeveloper(developer, controller.developer)
  const name = developer.displayName ?? developer.uniqueName ?? 'developer'
  const allItems = controller.groups.flatMap((group) => group.items)
  const selectedItem = allItems.find((item) => item.id === selected)
  const advice = open && memberKey ? controller.advise?.(memberKey) ?? null : null
  const waitingItems = controller.groups.find((group) => group.waitingForPredecessors)?.items
  const suggestedItems = advice && !controller.dependencyWarning
    ? advice.suggestedIds.flatMap((id) => waitingItems?.some((item) => item.id === id)
      ? [] : allItems.find((item) => item.id === id) ?? [])
    : []
  const previewItem = open && controller.previewSource ? preview : null
  const announcement = controller.success && isSameDeveloper(developer, controller.success.developer) ? controller.success.message : ''

  useEffect(() => {
    setSelected(null)
    setPreview(null)
    if (!open && wasOpen.current) trigger.current?.focus()
    wasOpen.current = open
  }, [open])

  // Once the preview closes, the dialog's focus trap has put focus back on the item's Preview button, unless the item has
  // left the queue; then focus goes to the picker's first button.
  useEffect(() => {
    const closed = hadPreview.current && !previewItem
    hadPreview.current = previewItem !== null
    if (!closed || !open) return
    const active = document.activeElement
    if (!active || active === document.body) picker.current?.querySelector<HTMLButtonElement>('button')?.focus()
  }, [open, previewItem])

  useEffect(() => {
    if (open && !controller.busy) {
      const control = picker.current?.querySelector<HTMLInputElement>('input:checked')
        ?? picker.current?.querySelector<HTMLInputElement>('input')
        ?? picker.current?.querySelector<HTMLButtonElement>('button')
      control?.focus()
    }
  }, [open, controller.busy, controller.dependenciesLoading])

  // The same item can show twice, as a suggestion and in its sprint; each list is its own radio group, so both rows read as chosen.
  const renderItem = (item: WorkItemSummary, radioName: string, key: string) => (
    <Box
      key={key}
      sx={{
        // MUI gives the radio input z-index 1; contain it so it scrolls beneath the sticky sprint header.
        isolation: 'isolate',
        display: 'flex', gap: 1, alignItems: 'center', px: 1, m: 0.5,
        borderRadius: 1, cursor: controller.busy ? 'default' : 'pointer',
        bgcolor: item.id === selected ? 'var(--stratakit-color-bg-glow-on-surface-accent-hover)' : undefined,
        '&:hover': {
          bgcolor: controller.busy ? undefined : item.id === selected
            ? 'var(--stratakit-color-bg-glow-on-surface-accent-hover)' : 'action.hover',
        },
        '&:has(input:focus-visible)': { outline: '2px solid var(--stratakit-color-border-info-base)', outlineOffset: -2 },
      }}
    >
      <Box component="label" sx={{ display: 'flex', flex: 1, minWidth: 0, gap: 1.25, alignItems: 'center', py: 1.25, cursor: 'inherit' }}>
        <Radio name={radioName} value={item.id} checked={selected === item.id} disabled={controller.busy} onChange={() => setSelected(item.id)} sx={{ flexShrink: 0, alignSelf: 'baseline' }} />
        <Typography component="span" variant="body-sm" sx={{ flex: 1, minWidth: 0, lineHeight: 1.4, overflowWrap: 'anywhere' }}>
          <WorkItemTypeIcon item={item} />
          {!item.workItemIconUrl ? <Box component="span" sx={visuallyHiddenSx}>{item.workItemType} </Box> : null}
          <Box component="strong" sx={{ fontWeight: 600, color: 'text.secondary', mr: 0.5, fontVariantNumeric: 'tabular-nums' }}>{item.id}</Box>
          {' '}{item.title}
          <AttentionTags tags={matchingAttentionTags(item, controller.attentionTags ?? [])} />
          {advice ? <AdviceChips item={item} advice={advice} /> : null}
        </Typography>
        <Box component="span" sx={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
          {typeof item.effort === 'number' && Number.isFinite(item.effort)
            ? <EffortBadge effort={item.effort} />
            : <Typography component="span" variant="caption-md" color="text.secondary">Not estimated</Typography>}
        </Box>
      </Box>
      {controller.previewSource ? (
        <AppTooltip title="Preview work item" describeChild>
          <IconButton
            nativeButton
            size="small"
            aria-label={`Preview ${item.id}`}
            aria-haspopup="dialog"
            disabled={controller.busy}
            onClick={() => setPreview({ ...item, workItemUrl: item.workItemUrl ?? controller.getWorkItemUrl(item.id) })}
          >
            <Icon href={svgVisibilityShow} />
          </IconButton>
        </AppTooltip>
      ) : null}
    </Box>
  )

  return (
    <Box sx={{ mt: 'auto', pt: 0.5 }}>
      {/* Stays mounted so the assignment is announced after the picker closes. */}
      <Box role="status" sx={visuallyHiddenSx}>{announcement}</Box>
      <Button
        ref={trigger}
        className="quick-assign-trigger"
        size="small"
        variant="text"
        startIcon={<Icon href={svgAdd} />}
        aria-label={`Quick assign to ${name}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        disabled={controller.busy}
        onClick={() => controller.open(developer)}
        sx={{ display: open ? 'none' : undefined }}
      >
        Quick assign
      </Button>
      {open ? (
        <Box
          component="section"
          ref={picker}
          id={id}
          aria-label={`Quick assign to ${name}`}
          aria-busy={controller.busy || controller.dependenciesLoading}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !controller.busy) {
              event.stopPropagation()
              controller.close()
            }
          }}
          sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'background.paper', overflow: 'hidden', mt: 0.5 }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, px: 1.5, py: 1 }}>
            <Typography render={<h3 />} variant="body-sm" sx={{ fontWeight: 700 }}>Assign to {name}</Typography>
            <Button size="small" variant="text" disabled={controller.busy} onClick={controller.close}>Close</Button>
          </Box>
          {controller.error ? <Alert severity="error" role="alert">{controller.error}</Alert> : null}
          {controller.dependencyWarning ? <Alert severity="warning" role="alert">{controller.dependencyWarning}</Alert> : null}
          {advice ? (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, pb: 1, typography: 'body-sm', color: 'text.secondary' }}>
              <Icon href={svgInfo} />
              <span>{advice.firstName} {advice.state}{advice.daysOff ? `. ${advice.daysOff}, already counted` : ''}.</span>
            </Box>
          ) : null}
          {controller.dependenciesLoading ? (
            <Typography role="status" variant="body-sm" color="text.secondary" sx={{ p: 1.5 }}>Checking predecessors...</Typography>
          ) : null}
          <Box role="radiogroup" hidden={controller.dependenciesLoading} aria-label="Available work items" sx={{ maxHeight: 320, overflowY: 'auto', overscrollBehavior: 'contain' }}>
            {!controller.dependenciesLoading && advice && suggestedItems.length > 0 ? (
              <Box component="section" aria-label={`Suggested for ${advice.firstName}`}>
                <Typography
                  render={<h4 />}
                  variant="body-sm"
                  sx={{
                    position: 'sticky', top: 0, zIndex: 1, bgcolor: 'background.default',
                    px: 1.5, py: 1, fontWeight: 600, color: 'text.secondary',
                    display: 'flex', alignItems: 'center', gap: 0.75,
                    borderBlock: '1px solid var(--stratakit-color-border-neutral-muted)',
                  }}
                >
                  <Icon href={svgFlag} />
                  Suggested for {advice.firstName}
                </Typography>
                {suggestedItems.map((item) => renderItem(item, `${id}-suggested`, `suggested-${item.id}`))}
              </Box>
            ) : null}
            {controller.dependenciesLoading ? null : controller.groups.length === 0 ? (
              <Typography role="status" variant="body-sm" color="text.secondary" sx={{ p: 1.5 }}>
                No unassigned, unblocked PBIs or bugs in New for this board scope.
              </Typography>
            ) : controller.groups.map((group) => (
              <Box component="section" key={group.key} aria-label={group.waitingForPredecessors ? group.label : `Sprint ${group.label}`}>
                <Typography
                  render={<h4 />}
                  variant="body-sm"
                  sx={{
                    position: 'sticky', top: 0, zIndex: 1, bgcolor: 'background.default',
                    px: 1.5, py: 1, fontWeight: 600, color: 'text.secondary',
                    display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 1,
                    borderBlock: '1px solid var(--stratakit-color-border-neutral-muted)',
                  }}
                >
                  {group.label}
                  {group.detail ? (
                    <Box component="span" sx={{ ml: 'auto', color: 'text.secondary', fontSize: 12, fontWeight: 400, whiteSpace: 'nowrap' }}>
                      {group.detail}
                    </Box>
                  ) : null}
                </Typography>
                {group.items.map((item) => renderItem(item, id, String(item.id)))}
              </Box>
            ))}
          </Box>
          {advice && advice.fits.size > 0 ? (
            <Typography variant="caption-md" color="text.secondary" sx={{ display: 'block', px: 1.5, py: 1, borderTop: '1px solid var(--stratakit-color-border-neutral-muted)' }}>
              Fits means it keeps {advice.firstName}’s open work at or under an even share of what’s left.
            </Typography>
          ) : null}
          <Box sx={{ display: 'flex', justifyContent: 'flex-end', px: 1.5, py: 1, borderTop: '1px solid var(--stratakit-color-border-neutral-muted)' }}>
            <Button
              size="small"
              color="primary"
              disabled={!selectedItem || controller.busy || controller.dependenciesLoading}
              onClick={() => { if (selectedItem) void controller.assign(selectedItem.id) }}
            >
              {controller.busy ? 'Assigning...' : `Assign to ${name}`}
            </Button>
          </Box>
        </Box>
      ) : null}
      {previewItem && controller.previewSource ? (
        <WorkItemDetailsDialog
          key={getItemKey(previewItem)}
          item={previewItem}
          source={controller.previewSource}
          onClose={() => setPreview(null)}
        />
      ) : null}
    </Box>
  )
}
