import { Box, Button, IconButton, Typography } from '@mui/material'
import { useTheme } from '@mui/material/styles'
import { Icon } from '@stratakit/mui'
import svgRowsCollapseAll from '@stratakit/icons/rows-collapse-all.svg'
import svgRowsExpandAll from '@stratakit/icons/rows-expand-all.svg'
import svgChevronRight from '@stratakit/icons/chevron-right.svg'
import { useCallback, useEffect, useMemo, useRef } from 'react'
import type { IdentityRef } from '../../../ado/identity'
import type { WorkItemSummary } from '../../../ado/queryEngine'
import type { CardChangeDetail } from '../hooks/useAdoHistoryHighlights'
import {
  DROP_COLUMN_ATTRIBUTE,
  DROP_LANE_ATTRIBUTE,
  useBoardDrag,
  type BoardDragSource,
  type BoardDropTarget,
} from '../hooks/useBoardDrag'
import { getBoardDropResult, type BoardDropResult, type LaneDrop } from '../utils/workItemEditing'
import { getStatusColumnColor, STATUS_COLUMNS, type StatusColumn } from '../utils/statusColumnStyles'
import {
  BOARD_COLUMN_DIVIDER as COLUMN_DIVIDER,
  BOARD_FLOW_HEADER_HEIGHT,
  BOARD_HEADER_HEIGHT,
  getCollapsedCellCardLimit,
  isCompactStatusColumn,
  type BoardLayout,
} from '../utils/boardLayout'
import type { ColumnFlow } from '../utils/columnFlow'
import { formatEffortPoints } from '../utils/sprintEffortTotals'
import { ColumnFlowLine } from './ColumnFlowLine'
import { DevelopmentCard } from './DevelopmentCard'
import { EditableWorkItemCard } from './WorkItemActions'
import { useWorkItemEditing, useWorkItemEditOptions } from './workItemEditingContext'
import { BoardDragGhost, DropSlots } from './BoardDragLayer'
import { getDropCellState, getDropCellSx } from './boardDropDisplay'
import { JourneyGhostLayer } from './JourneyGhostLayer'
import type { WorkItemCardHighlightState } from './workItemCardDisplay'
import type { SprintJourney } from '../utils/sprintJourney'
import { AppTooltip } from './AppTooltip'
import { ColumnRailMark } from './ColumnRailMark'
import { TERTIARY_TEXT_COLOR, visuallyHiddenSx } from './developmentCardDisplay'
import { partitionHighlighted, type AttentionFacetKey, type AttentionTone } from './boardAttention'
import { BoardLaneHead, CollapsedLaneSummary } from './BoardLane'
import { getLaneSummary, presentingFrameShadow, type LaneSummary } from './laneSummary'
import { isStandupSpeakerRow } from './standupOrder'
import type { SprintRemoval } from '../utils/sprintLens'
import type { QuickAssignController } from '../hooks/useQuickAssign'
import { QuickAssignCell } from './QuickAssignCell'

const NO_SIGNALS: ReadonlyMap<number, ReadonlySet<AttentionFacetKey>> = new Map()
const NO_COLLAPSED_ROWS: ReadonlySet<string> = new Set()
const NO_COLLAPSED_COLUMNS: ReadonlySet<StatusColumn> = new Set()
/** How far cells recede when they do not match the facet in focus. */
const DIMMED_OPACITY = 0.35

/** A lane-level fact shown as a badge in the lane head, such as how much scope was added. */
export type LaneNote = {
  key: string
  label: string
  tone: AttentionTone | 'neutral'
  iconHref: string
  description?: string
}

export type BoardRowData = {
  key: string
  label: string
  avatarDescriptor?: string
  avatarUrl?: string
  /** Set on team member rows; absent on the Unassigned and Assignee unavailable rows. */
  memberIdentity?: IdentityRef
  /** QA tester rows follow developer rows in an opt-in Development standup. */
  isQaTester?: boolean
  isUnassigned?: boolean
  /** A StrataKit icon shown in place of the avatar, for lanes that are not people. */
  iconHref?: string
  /** A quieter line under the label, such as a sprint's dates. */
  subtitle?: string
  /** The lane head counts every card ("8 items · 21 pts") rather than only open ones. */
  countsAllItems?: boolean
  /** The lane starts collapsed until it is toggled. */
  defaultCollapsed?: boolean
  /** The lane holds cards that have left the board's scope: they are drawn as outlines and its effort counts as removed. */
  ghost?: boolean
  /** Lane facts shown after the attention flags. */
  notes?: LaneNote[]
  /** Neutral facts about the developer, such as "Has room" or "Out Thu–Fri". */
  availability?: LaneNote[]
  /** A lane-level Needs attention facet is on: matching lanes stand out and the rest recede. */
  emphasis?: 'match' | 'dim'
  /** Shows the lane's Quick assign button without hovering, as the Can take work facet offers it. */
  revealQuickAssign?: boolean
  /** What dropping a card on the lane changes, or why it can't take cards; lanes without it take none. */
  drop?: LaneDrop
}

type KanbanBoardGridProps = {
  quickAssign?: QuickAssignController
  layout: BoardLayout
  rows: BoardRowData[]
  cardsByCell: Record<string, WorkItemSummary[]>
  expandedCells: Record<string, boolean>
  currentIterationName: string | null
  statusItemCounts: Record<StatusColumn, number>
  statusEffortTotals: Record<StatusColumn, number>
  onSetCellExpanded: (cellKey: string, expanded: boolean) => void
  changeHighlightsByItemId: Record<number, WorkItemCardHighlightState>
  changeDetailsByItemId?: Record<number, CardChangeDetail>
  compactCards?: boolean
  rolledOverItemIds: Record<number, boolean>
  /** Cards matching the selected Needs attention facet, or null while none is selected. */
  highlightedItemIds?: ReadonlySet<number> | null
  statusMatchCounts?: Record<StatusColumn, number> | null
  /** Each card's Needs attention signals, for the lane summaries. */
  signalsByItemId?: ReadonlyMap<number, ReadonlySet<AttentionFacetKey>>
  collapsedColumns?: ReadonlySet<StatusColumn>
  onToggleColumnCollapsed?: (status: StatusColumn) => void
  collapsedRowKeys?: ReadonlySet<string>
  /** Lanes can only be collapsed when these are provided. */
  onToggleRowCollapsed?: (rowKey: string) => void
  onSetAllRowsCollapsed?: (collapsed: boolean) => void
  /** In standup, the speaker's lane shows every card and every other lane collapses. */
  presentingRowKey?: string | null
  /** Replaces the "Team member" corner heading, for boards whose lanes are not people. */
  cornerLabel?: string
  /**
   * The developer each card belongs to, for boards whose lanes are not people: cards show their
   * owner's avatar and judge handoffs against them rather than the lane.
   */
  ownerByItemId?: ReadonlyMap<number, IdentityRef>
  /** Sprint journeys, which add captions, trails, and the hover ghost to cards. */
  journeysByItemId?: Record<number, SprintJourney>
  /** Where the cards in ghost lanes went when they left the sprint. */
  removalsByItemId?: ReadonlyMap<number, SprintRemoval>
  /** How each column has moved this sprint; when set, the headers grow a flow line under the title. */
  columnFlows?: Record<StatusColumn, ColumnFlow> | null
  /** Set while the sprint is replayed to a past day: live cards show how they stood at this moment. */
  cardsAsOf?: number
}

export function KanbanBoardGrid({
  quickAssign,
  layout,
  rows,
  cardsByCell,
  expandedCells,
  currentIterationName,
  statusItemCounts,
  statusEffortTotals,
  onSetCellExpanded,
  changeHighlightsByItemId,
  changeDetailsByItemId,
  compactCards = false,
  rolledOverItemIds,
  highlightedItemIds = null,
  statusMatchCounts = null,
  signalsByItemId = NO_SIGNALS,
  collapsedColumns = NO_COLLAPSED_COLUMNS,
  onToggleColumnCollapsed,
  collapsedRowKeys = NO_COLLAPSED_ROWS,
  onToggleRowCollapsed,
  onSetAllRowsCollapsed,
  presentingRowKey = null,
  cornerLabel,
  ownerByItemId,
  journeysByItemId,
  removalsByItemId,
  columnFlows = null,
  cardsAsOf,
}: KanbanBoardGridProps) {
  const theme = useTheme()
  const scrollerRef = useRef<HTMLDivElement>(null)
  const cardsAreaRef = useRef<HTMLDivElement>(null)
  const columnToFocus = useRef<StatusColumn | null>(null)
  const { gridTemplate, minWidth, blockedRail } = layout
  const headerHeight = columnFlows ? BOARD_FLOW_HEADER_HEIGHT : BOARD_HEADER_HEIGHT
  // Blocked is the only tinted column, and only while it holds cards.
  const blockedTint = `color-mix(in srgb, ${getStatusColumnColor('Blocked', theme.palette)} 8%, transparent)`
  const isRail = (status: StatusColumn) => collapsedColumns.has(status) || (status === 'Blocked' && blockedRail)
  const toggleColumn = (status: StatusColumn) => {
    columnToFocus.current = status
    onToggleColumnCollapsed?.(status)
  }
  useEffect(() => {
    const status = columnToFocus.current
    if (!status) return
    scrollerRef.current?.querySelector<HTMLButtonElement>(`[data-column-toggle="${status}"]`)?.focus()
    columnToFocus.current = null
  }, [collapsedColumns])
  const laneSummaries = useMemo(
    () => new Map<string, LaneSummary>(rows.map((row) => [row.key, getLaneSummary(row.key, cardsByCell, signalsByItemId)])),
    [cardsByCell, rows, signalsByItemId],
  )
  const memberCount = rows.filter(isStandupSpeakerRow).length

  // Dragging a card to another lane or column edits it: the lane's assignee or sprint, and the column's state.
  const editor = useWorkItemEditing()?.editor
  const editOptions = useWorkItemEditOptions()
  const rowsByKey = useMemo(() => new Map(rows.map((row) => [row.key, row])), [rows])
  const resolveDrop = useCallback((source: BoardDragSource, target: BoardDropTarget): BoardDropResult => (editor && editOptions
    ? getBoardDropResult({
        item: source.item,
        fromLaneKey: source.laneKey,
        toLaneKey: target.laneKey,
        toLane: rowsByKey.get(target.laneKey)?.drop,
        fromColumn: source.column,
        toColumn: target.column,
        states: editOptions.statesFor(source.item),
        tagRules: editOptions.tagRules,
      })
    : { kind: 'none' }), [editor, editOptions, rowsByKey])
  const dragEnabled = Boolean(editor && !editor.lockedReason && cardsAsOf === undefined)
  const { drag, getDragProps, setGhost } = useBoardDrag({
    enabled: dragEnabled,
    scrollerRef,
    resolve: resolveDrop,
    onDrop: (source, option) => void editor?.save(source.item, option.changes),
    onRefused: (_source, reason) => editor?.notify(reason, 'warning'),
  })
  const dragSource = drag?.source ?? null
  const dropResults = useMemo(() => {
    if (!dragSource) return null
    const results = new Map<string, BoardDropResult>()
    for (const row of rows) {
      results.set(`${row.key}|*`, resolveDrop(dragSource, { laneKey: row.key, column: null }))
      for (const status of STATUS_COLUMNS) {
        results.set(`${row.key}|${status}`, resolveDrop(dragSource, { laneKey: row.key, column: status }))
      }
    }
    return results
  }, [dragSource, resolveDrop, rows])
  // Cells are marked whenever cards can be dragged, so the first move past the threshold already finds its target.
  const getDropTarget = (laneKey: string, column: StatusColumn | null) => {
    if (!dragEnabled) return null
    const attributes = { [DROP_LANE_ATTRIBUTE]: laneKey, [DROP_COLUMN_ATTRIBUTE]: column ?? undefined }
    if (!drag || !dropResults) return { state: undefined, attributes, slots: null }
    const over = drag.target?.laneKey === laneKey && drag.target.column === column
    const result = over ? drag.result : dropResults.get(`${laneKey}|${column ?? '*'}`)
    return {
      state: getDropCellState(result, over),
      attributes,
      // A column that offers several of the card's states lets the pointer pick one.
      slots: over && result?.kind === 'options' && result.options.length > 1 ? result.options : null,
    }
  }
  const renderSlots = (target: ReturnType<typeof getDropTarget>, narrow = false) => (target?.slots && drag
    ? <DropSlots options={target.slots} selected={drag.slot} stickyTop={headerHeight + 8} narrow={narrow} />
    : null)

  useEffect(() => {
    const scroller = scrollerRef.current
    const lane = presentingRowKey && scroller
      ? [...scroller.querySelectorAll<HTMLElement>('[data-lane]')].find((head) => head.dataset.lane === presentingRowKey)
      : undefined
    if (!scroller || !lane) {
      return
    }

    const top = scroller.scrollTop + lane.getBoundingClientRect().top - scroller.getBoundingClientRect().top - headerHeight
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
    scroller.scrollTo({ top: Math.max(0, top), behavior: reduceMotion ? 'auto' : 'smooth' })
  }, [headerHeight, presentingRowKey])

  return (
    <Box sx={{ height: '100%' }}>
      <Box
        ref={scrollerRef}
        sx={{
          height: '100%',
          overflow: 'auto',
          scrollbarGutter: 'stable',
          bgcolor: 'background.default',
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <Box
          sx={{
            minWidth,
            minHeight: '100%',
            // The scroller is a flex column; shrinking to its height would cut the column backgrounds off at the first screen.
            flexShrink: 0,
            display: 'flex',
            flexDirection: 'column',
          }}
        >
          <Box
            sx={{
              position: 'sticky',
              top: 0,
              zIndex: 3,
            }}
          >
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: gridTemplate,
                borderBottom: '1px solid',
                borderColor: 'divider',
                bgcolor: 'background.paper',
              }}
            >
              <Box
                sx={{
                  position: 'sticky',
                  left: 0,
                  zIndex: 4,
                  pl: 2,
                  pr: 1,
                  height: headerHeight,
                  display: 'flex',
                  alignItems: 'center',
                  gap: 0.25,
                  borderRight: '1px solid',
                  borderColor: 'divider',
                  bgcolor: 'background.paper',
                }}
              >
                <Typography variant="body-sm" sx={{ fontWeight: 700, mr: 'auto', whiteSpace: 'nowrap' }}>
                  {cornerLabel ?? 'Team member'}
                  {!cornerLabel && memberCount > 0 ? (
                    <>
                      <Box component="span" aria-hidden="true" sx={{ fontWeight: 500, color: TERTIARY_TEXT_COLOR }}>
                        {` · ${memberCount}`}
                      </Box>
                      <Box component="span" sx={visuallyHiddenSx}>
                        {` (${memberCount} ${memberCount === 1 ? 'person' : 'people'})`}
                      </Box>
                    </>
                  ) : null}
                </Typography>
                {onSetAllRowsCollapsed ? (
                  <>
                    <IconButton size="small" label="Collapse all lanes" onClick={() => onSetAllRowsCollapsed(true)}>
                      <Icon href={svgRowsCollapseAll} />
                    </IconButton>
                    <IconButton size="small" label="Expand all lanes" onClick={() => onSetAllRowsCollapsed(false)}>
                      <Icon href={svgRowsExpandAll} />
                    </IconButton>
                  </>
                ) : null}
              </Box>

              {STATUS_COLUMNS.map((status, columnIndex) => isRail(status) && collapsedColumns.has(status) ? (
                <Box key={status} data-column-header={status} sx={{ height: headerHeight, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: columnIndex > 0 ? COLUMN_DIVIDER : undefined }}>
                  <Typography render={<h2 />} variant="body-sm" sx={visuallyHiddenSx}>{status}</Typography>
                  <IconButton
                    size="small"
                    label={`Expand ${status} column`}
                    aria-expanded={false}
                    data-column-toggle={status}
                    onClick={() => toggleColumn(status)}
                  >
                    <ColumnRailMark color={getStatusColumnColor(status, theme.palette)} count={statusItemCounts[status]} />
                  </IconButton>
                </Box>
              ) : isRail(status) ? (
                <AppTooltip key={status} title="No blocked cards" placement="bottom">
                  <Box
                    tabIndex={0}
                    data-blocked-rail=""
                    sx={{
                      position: 'relative',
                      height: headerHeight,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: columnIndex > 0 ? COLUMN_DIVIDER : undefined,
                    }}
                  >
                    <Typography render={<h2 />} variant="body-sm" sx={visuallyHiddenSx}>
                      {status}
                    </Typography>
                    <ColumnRailMark color={getStatusColumnColor(status, theme.palette)} count={statusItemCounts[status]}>
                      <Box component="span" sx={visuallyHiddenSx}> cards, none blocked</Box>
                    </ColumnRailMark>
                  </Box>
                </AppTooltip>
              ) : (
                <Box
                  key={status}
                  data-column-header={status}
                  sx={{
                    px: 1.5,
                    py: columnFlows ? 1 : 0,
                    height: headerHeight,
                    display: 'flex',
                    alignItems: columnFlows ? 'stretch' : 'center',
                    gap: 1,
                    minWidth: 0,
                    boxShadow: columnIndex > 0 ? COLUMN_DIVIDER : undefined,
                  }}
                >
                  <Box
                    sx={{
                      width: 4,
                      height: columnFlows ? 'auto' : 16,
                      borderRadius: 999,
                      bgcolor: getStatusColumnColor(status, theme.palette),
                      flex: '0 0 auto',
                    }}
                  />
                  <Box sx={{ flex: '1 1 auto', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 0.5 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
                      <Typography render={<h2 />} variant="body-sm" sx={{ fontWeight: 700 }}>
                        {status}
                      </Typography>
                      <Box
                        component="span"
                        sx={{
                          minWidth: 20,
                          height: 18,
                          px: 0.75,
                          borderRadius: 999,
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          bgcolor: 'var(--stratakit-color-bg-glow-on-surface-neutral-pressed)',
                          color: 'text.secondary',
                          fontSize: 11,
                          fontWeight: 700,
                          fontVariantNumeric: 'tabular-nums',
                          flex: '0 0 auto',
                        }}
                      >
                        {statusMatchCounts ? (
                          <>
                            <Box component="span" aria-hidden="true">
                              {statusMatchCounts[status]}
                              <Box component="span" sx={{ fontWeight: 500, color: TERTIARY_TEXT_COLOR }}>/{statusItemCounts[status]}</Box>
                            </Box>
                            <Box component="span" sx={visuallyHiddenSx}>
                              {statusMatchCounts[status]} of {statusItemCounts[status]} highlighted
                            </Box>
                          </>
                        ) : statusItemCounts[status]}
                      </Box>

                      <AppTooltip
                        title={
                          currentIterationName
                            ? `Effort total includes visible items from ${currentIterationName} only.`
                            : 'Effort total includes visible items from the current sprint only.'
                        }
                      >
                        <Typography
                          component="span"
                          variant="caption-md"
                          tabIndex={0}
                          sx={{ ml: 'auto', color: 'text.secondary', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}
                        >
                          <Box component="span" sx={visuallyHiddenSx}>Current sprint effort: </Box>
                          {formatEffortPoints(statusEffortTotals[status])}
                        </Typography>
                      </AppTooltip>
                    </Box>
                    {columnFlows ? <ColumnFlowLine status={status} flow={columnFlows[status]} /> : null}
                  </Box>
                  {onToggleColumnCollapsed ? (
                    <IconButton
                      size="small"
                      label={`Collapse ${status} column`}
                      aria-expanded={true}
                      data-column-toggle={status}
                      onClick={() => toggleColumn(status)}
                    >
                      <Icon href={svgChevronRight} style={{ transform: 'rotate(180deg)' }} />
                    </IconButton>
                  ) : null}
                </Box>
              ))}
            </Box>
          </Box>

          <Box
            ref={cardsAreaRef}
            sx={{
              position: 'relative',
              flex: '1 0 auto',
              minWidth,
              bgcolor: 'background.default',
            }}
          >
            {journeysByItemId ? <JourneyGhostLayer containerRef={cardsAreaRef} journeysByItemId={journeysByItemId} /> : null}
            <Box
              aria-hidden="true"
              sx={{
                position: 'absolute',
                inset: 0,
                minWidth,
                display: 'grid',
                gridTemplateColumns: gridTemplate,
                pointerEvents: 'none',
              }}
            >
              <Box
                sx={{
                  bgcolor: 'background.paper',
                  position: 'sticky',
                  left: 0,
                  zIndex: 1,
                  borderRight: '1px solid',
                  borderColor: 'divider',
                }}
              />
              {STATUS_COLUMNS.map((status, columnIndex) => (
                <Box
                  key={`background-${status}`}
                  data-board-column={status}
                  sx={{
                    boxShadow: columnIndex > 0 ? COLUMN_DIVIDER : undefined,
                    bgcolor: status === 'Blocked' && !blockedRail ? blockedTint : undefined,
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'flex-start',
                  }}
                >
                  {isRail(status) && !collapsedColumns.has(status) ? (
                    <Box
                      component="span"
                      sx={{
                        position: 'sticky',
                        top: headerHeight + 12,
                        mt: 1.5,
                        writingMode: 'vertical-rl',
                        transform: 'rotate(180deg)',
                        fontSize: 11,
                        fontWeight: 600,
                        letterSpacing: '0.04em',
                        color: TERTIARY_TEXT_COLOR,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {status} · {statusItemCounts[status] || 'none'}
                    </Box>
                  ) : null}
                </Box>
              ))}
            </Box>

            <Box
              sx={{
                position: 'relative',
                zIndex: 1,
                display: 'grid',
                gridTemplateColumns: gridTemplate,
                gridAutoRows: 'max-content',
                minWidth,
              }}
            >
              {rows.map((row) => {
                const presenting = row.key === presentingRowKey
                const collapsed = presentingRowKey ? !presenting : collapsedRowKeys.has(row.key)
                const toggleCollapsed = onToggleRowCollapsed ? () => onToggleRowCollapsed(row.key) : undefined
                // The speaker's lane stays in full view whatever facet is on.
                const laneDimmed = row.emphasis === 'dim' && !presenting

                return (
                <Box key={row.key} sx={{ display: 'contents' }}>
                <BoardLaneHead
                  row={row}
                  summary={laneSummaries.get(row.key) ?? getLaneSummary(row.key, cardsByCell, signalsByItemId)}
                  collapsed={collapsed}
                  onToggleCollapsed={toggleCollapsed}
                  presenting={presenting}
                  headerHeight={headerHeight}
                  drop={dragEnabled ? { state: getDropTarget(row.key, null)?.state } : undefined}
                />

                {STATUS_COLUMNS.map((status, columnIndex) => {
                  const cellKey = `${row.key}:${status}`
                  const frame = presenting ? presentingFrameShadow({ right: columnIndex === STATUS_COLUMNS.length - 1 }) : undefined
                  const dropTarget = getDropTarget(row.key, status)
                  if (isRail(status)) {
                    const items = cardsByCell[cellKey] ?? []
                    const highlightedCount = highlightedItemIds
                      ? row.ghost ? 0 : items.filter((item) => highlightedItemIds.has(item.id)).length
                      : null
                    return (
                      <Box
                        key={cellKey}
                        data-collapsed-column-cell={collapsedColumns.has(status) ? status : undefined}
                        {...dropTarget?.attributes}
                        sx={{
                          position: dropTarget?.slots ? 'relative' : undefined,
                          borderBottom: '1px solid',
                          borderColor: 'divider',
                          boxShadow: frame,
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          minWidth: 0,
                          px: 0.5,
                          py: 0.75,
                          opacity: laneDimmed ? DIMMED_OPACITY : highlightedCount === 0 ? DIMMED_OPACITY : undefined,
                          ...getDropCellSx(dropTarget?.state, frame),
                        }}
                      >
                        {collapsedColumns.has(status) ? (
                          <CollapsedLaneSummary
                            status={status}
                            items={items}
                            signalsByItemId={signalsByItemId}
                            highlightedCount={highlightedCount}
                            ghost={row.ghost}
                            narrow
                          />
                        ) : null}
                        {renderSlots(dropTarget, true)}
                      </Box>
                    )
                  }

                  if (collapsed) {
                    const items = cardsByCell[cellKey] ?? []
                    const highlightedCount = highlightedItemIds
                      ? row.ghost ? 0 : items.filter((item) => highlightedItemIds.has(item.id)).length
                      : null

                    return (
                      <Box
                        key={cellKey}
                        data-collapsed-cell=""
                        {...dropTarget?.attributes}
                        // The chevron is the keyboard path; a click anywhere in the summary is a mouse shortcut.
                        onClick={toggleCollapsed}
                        sx={{
                          position: 'relative',
                          px: 1.25,
                          py: 0.75,
                          borderBottom: '1px solid',
                          borderColor: 'divider',
                          minWidth: 0,
                          display: 'flex',
                          alignItems: 'center',
                          cursor: toggleCollapsed ? 'pointer' : undefined,
                          opacity: laneDimmed || highlightedCount === 0 ? DIMMED_OPACITY : undefined,
                          ...getDropCellSx(dropTarget?.state),
                        }}
                      >
                        <CollapsedLaneSummary
                          status={status}
                          items={items}
                          signalsByItemId={signalsByItemId}
                          highlightedCount={highlightedCount}
                          ghost={row.ghost}
                        />
                        {renderSlots(dropTarget)}
                      </Box>
                    )
                  }

                  const { items: cellItems, matchCount } = partitionHighlighted(cardsByCell[cellKey] ?? [], row.ghost ? null : highlightedItemIds)
                  const compact = isCompactStatusColumn(status, compactCards)
                  // Matching cards are never tucked behind Show more, and the speaker's lane shows everything.
                  const cardLimit = presenting ? Infinity : Math.max(getCollapsedCellCardLimit(compact), matchCount)
                  const isExpanded = expandedCells[cellKey] === true
                  const visibleItems = isExpanded
                    ? cellItems
                    : cellItems.slice(0, cardLimit)
                  const hiddenCount = Math.max(cellItems.length - visibleItems.length, 0)

                  return (
                    <Box
                      key={cellKey}
                      {...dropTarget?.attributes}
                      sx={{
                        // Holds the state picker while a card is dragged over.
                        position: drag ? 'relative' : undefined,
                        px: 1.25,
                        py: 1,
                        borderBottom: '1px solid',
                        borderColor: 'divider',
                        boxShadow: frame,
                        minHeight: 92,
                        minWidth: 0,
                        display: status === 'New' && quickAssign ? 'flex' : undefined,
                        flexDirection: status === 'New' && quickAssign ? 'column' : undefined,
                        '& .quick-assign-trigger': row.revealQuickAssign ? { opacity: 1, pointerEvents: 'auto' } : { opacity: 0, pointerEvents: 'none' },
                        '&:hover .quick-assign-trigger, &:focus-within .quick-assign-trigger': { opacity: 1, pointerEvents: 'auto' },
                        '@media (hover: none)': { '& .quick-assign-trigger': { opacity: 1, pointerEvents: 'auto' } },
                        opacity: laneDimmed ? DIMMED_OPACITY : undefined,
                        ...getDropCellSx(dropTarget?.state, frame),
                      }}
                    >
                      <Box
                        sx={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignContent: 'flex-start',
                          gap: 0.75,
                        }}
                      >
                        {visibleItems.map((item) => {
                          const owner = ownerByItemId ? ownerByItemId.get(item.id) ?? null : null
                          const removal = row.ghost ? removalsByItemId?.get(item.id) ?? { to: null, at: null } : undefined
                          // Tester lanes repeat cards placed by their QA buckets, so cards move from their developer's lane.
                          const movable = !removal && !row.isQaTester
                          return (
                            <EditableWorkItemCard
                              key={item.id}
                              item={item}
                              enabled={!removal && cardsAsOf === undefined}
                              dragProps={movable ? getDragProps({ item, laneKey: row.key, column: status }) : undefined}
                              dragging={dragSource?.item.id === item.id && dragSource.laneKey === row.key}
                            >
                              <DevelopmentCard
                                item={item}
                                highlightState={changeHighlightsByItemId[item.id] ?? 'none'}
                                changeDetail={changeDetailsByItemId?.[item.id]}
                                currentIterationName={currentIterationName}
                                rowMember={ownerByItemId ? owner : row.memberIdentity}
                                showRolloverIndicator={rolledOverItemIds[item.id] === true}
                                compact={compact}
                                emphasis={highlightedItemIds ? (!removal && highlightedItemIds.has(item.id) ? 'match' : 'dim') : undefined}
                                journey={removal ? undefined : journeysByItemId?.[item.id]}
                                owner={owner}
                                removal={removal}
                                asOf={removal ? undefined : cardsAsOf}
                              />
                            </EditableWorkItemCard>
                          )
                        })}
                      </Box>

                      {hiddenCount > 0 ? (
                        <Button
                          size="small"
                          variant="text"
                          sx={{ mt: 0.5, px: 0.5, minWidth: 0, alignSelf: 'flex-start' }}
                          onClick={() => onSetCellExpanded(cellKey, true)}
                        >
                          Show {hiddenCount} more
                        </Button>
                      ) : null}

                      {isExpanded && cellItems.length > cardLimit ? (
                        <Button
                          size="small"
                          variant="text"
                          sx={{ mt: 0.5, px: 0.5, minWidth: 0, alignSelf: 'flex-start' }}
                          onClick={() => onSetCellExpanded(cellKey, false)}
                        >
                          Show less
                        </Button>
                      ) : null}
                      {status === 'New' && quickAssign && row.memberIdentity && !row.isQaTester && !row.ghost ? (
                        <QuickAssignCell developer={row.memberIdentity} memberKey={row.key} controller={quickAssign} />
                      ) : null}
                      {renderSlots(dropTarget)}
                    </Box>
                  )
                })}
                </Box>
                )
              })}
            </Box>
          </Box>
        </Box>
      </Box>
      {drag ? <BoardDragGhost drag={drag} ghostRef={setGhost} /> : null}
    </Box>
  )
}