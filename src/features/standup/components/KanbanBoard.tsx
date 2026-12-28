import { Box, Typography } from '@mui/material'
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { IdentityRef } from '../../../ado/identity'
import { toIdentityKeys } from '../../../ado/identity'
import type {
  IterationWindowInfo,
  ResolvedWorkItemAssignee,
  TeamIterationOption,
  TeamMember,
  WorkItemSummary,
} from '../../../ado/queryEngine'
import { getBoardLayout } from '../utils/boardLayout'
import { getColumnFlows } from '../utils/columnFlow'
import { getCurrentSprintEffortTotals } from '../utils/sprintEffortTotals'
import { STATUS_COLUMNS, type StatusColumn } from '../utils/statusColumnStyles'
import { KanbanBoardGrid, type BoardRowData } from './KanbanBoardGrid'
import { KanbanBoardLoadingState } from './KanbanBoardLoadingState'
import { AdoErrorNotice } from './AdoErrorNotice'
import type { CardChangeDetail, ChangeHighlightState } from '../hooks/useAdoHistoryHighlights'
import type { EffortFlowPoint } from '../hooks/useEffortFlowHistory'
import { sortWorkItemsBySprintAndId } from '../utils/workItemSorting'
import { getAssignmentMemberRows } from '../utils/assignmentMembers'
import { getVisibleBoardRows } from '../utils/boardRowVisibility'
import {
  getRemovedCardStatus,
  getSprintLensRowKey,
  getSprintLensRows,
  getSprintRemovals,
  isSprintLensItem,
  resolveSprintLensScope,
  SCOPE_REMOVED_ROW_KEY,
} from '../utils/sprintLens'
import type { SprintDeparture, SprintJourney } from '../utils/sprintJourney'
import { getReplayFlowPoints, getSprintReplayBoard } from '../utils/sprintReplay'
import type { SprintScopeState } from '../hooks/useSprintScopeChanges'
import type { QualityAssuranceBucket } from '../utils/qualityAssuranceBuckets'
import { AttentionBar, type AttentionBarFacet } from './AttentionBar'
import {
  getBoardAttention,
  getHighlightedItemIds,
  PEOPLE_ATTENTION_FACETS,
  SPRINT_ATTENTION_FACETS,
  type AttentionFacetKey,
} from './boardAttention'
import {
  getLaneAvailabilityNotes,
  isLaneFacetKey,
  LANE_FACETS,
  laneMatchesFacet,
  type LaneFacetKey,
} from './laneAvailability'
import type { SprintRecoveryLane } from '../utils/sprintRecoveryInput'
import { StandupPresenterBar } from './StandupPresenterBar'
import { getStandupOrder, isStandupSpeakerRow, resolveStandupSpeakers, type StandupOrderMode } from './standupOrder'
import type { QuickAssignController } from '../hooks/useQuickAssign'
import { getUnassignedWorkItemGroups } from '../utils/quickAssign'

const LOADING_LAYOUT = getBoardLayout(true)
const NO_JOURNEYS: Record<number, SprintJourney> = {}
const NO_HIGHLIGHTS: Record<number, ChangeHighlightState> = {}
const NO_QA_BUCKETS: QualityAssuranceBucket[] = []
const NO_QA_TESTERS: TeamMember[] = []
const REVEAL_OUTLINE_MS = 2400

/** Card facets pick out cards; lane facets pick out developers, from the sprint's recovery plan. */
type BoardFacetKey = AttentionFacetKey | LaneFacetKey
const PEOPLE_FACETS_WITH_LANES: readonly AttentionBarFacet<BoardFacetKey>[] = [...PEOPLE_ATTENTION_FACETS, ...LANE_FACETS]

function isUnassigned(assignee: ResolvedWorkItemAssignee | undefined): boolean {
  return !assignee || assignee.kind === 'unassigned'
}

/** Developers lays the board out by developer; Sprint lays the same cards out by sprint. */
export type BoardLens = 'people' | 'sprint'

type KanbanBoardProps = {
  quickAssign?: QuickAssignController
  patConfigured: boolean
  isLoading: boolean
  membersError: string | null
  workItemsError: string | null
  assigneesError: string | null
  members: TeamMember[]
  selectedMemberFilter: string
  hideUsersWithNoActivity?: boolean
  hideUsersWithOnlyStaleDoneWork?: boolean
  workItems: WorkItemSummary[]
  currentIterationName: string | null
  changeHighlightsByItemId: Record<number, ChangeHighlightState>
  changeDetailsByItemId?: Record<number, CardChangeDetail>
  compactCards?: boolean
  rolledOverItemIds: Record<number, boolean>
  workItemAssignees: Record<number, ResolvedWorkItemAssignee>
  /** Walks the team lane by lane; see StandupPresenterBar. */
  standupActive?: boolean
  onStandupEnd?: () => void
  lens?: BoardLens
  /** Sprint lens only: each card's journey through the current sprint. */
  journeysByItemId?: Record<number, SprintJourney>
  /** Sprint lens only: sprint-start membership, which splits the current sprint into committed, added, and removed lanes. */
  sprintScope?: SprintScopeState
  /** Sprint lens only: when and from which column each removed card left the sprint. */
  departuresByItemId?: Record<number, SprintDeparture>
  /** Identifies the next sprint in Developers and provides lane dates in Sprint. */
  iterationWindow?: IterationWindowInfo
  teamIterations?: TeamIterationOption[]
  /** Sprint lens only: each column's effort by day, for the flow headers. */
  effortFlowPoints?: EffortFlowPoint[]
  /**
   * Sprint lens only: replays the current sprint to the end of a past day, showing each card where it
   * stood then. Null or unset shows today.
   */
  replayAt?: number | null
  /**
   * Developers lens only: each developer's neutral availability facts and how their queue compares with the team's,
   * keyed by lane. Unset when the sprint has no plan, which leaves the lane labels and lane facets out.
   */
  laneAvailability?: ReadonlyMap<string, SprintRecoveryLane>
  /** Sprint lens only: expands these lanes once for each new nonce, as after a sprint close-out. */
  expandRequest?: { rowKeys: readonly string[]; nonce: number } | null
  /**
   * Scrolls to these cards and outlines them briefly for each new nonce, opening any lane, column or Show more that hides
   * them. Cards the board's filters leave out can't be shown.
   */
  revealRequest?: { itemIds: readonly number[]; nonce: number } | null
  includeQaTestersInStandup?: boolean
  qaBuckets?: QualityAssuranceBucket[]
  /** The team's QA testers, resolved from QA options or inferred from QA activity. */
  qaTesters?: TeamMember[]
}

export const KanbanBoard = memo(function KanbanBoard({
  quickAssign,
  patConfigured,
  isLoading,
  membersError,
  workItemsError,
  assigneesError,
  members,
  selectedMemberFilter,
  hideUsersWithNoActivity = false,
  hideUsersWithOnlyStaleDoneWork = false,
  workItems,
  currentIterationName,
  changeHighlightsByItemId,
  changeDetailsByItemId,
  compactCards = false,
  rolledOverItemIds,
  workItemAssignees,
  standupActive = false,
  onStandupEnd,
  lens = 'people',
  journeysByItemId = NO_JOURNEYS,
  sprintScope,
  departuresByItemId,
  iterationWindow,
  teamIterations,
  effortFlowPoints,
  replayAt = null,
  laneAvailability,
  expandRequest = null,
  revealRequest = null,
  includeQaTestersInStandup = false,
  qaBuckets = NO_QA_BUCKETS,
  qaTesters = NO_QA_TESTERS,
}: KanbanBoardProps) {
  const isSprintLens = lens === 'sprint'
  const replayingAt = isSprintLens ? replayAt : null
  const [expandedCells, setExpandedCells] = useState<Record<string, boolean>>({})
  const [collapsedColumns, setCollapsedColumns] = useState<ReadonlySet<StatusColumn>>(() => new Set())
  const [selectedFacet, setSelectedFacet] = useState<BoardFacetKey | null>(null)
  const lanePlan = isSprintLens ? undefined : laneAvailability
  // A lane facet needs the plan behind it, so it lapses if the plan goes away.
  const attentionFacet = isLaneFacetKey(selectedFacet) && !lanePlan ? null : selectedFacet
  const laneFacet = isLaneFacetKey(attentionFacet) ? attentionFacet : null
  const cardFacet = isLaneFacetKey(attentionFacet) ? null : attentionFacet
  // Explicit choices only; lanes without one fall back to their defaultCollapsed.
  const [collapseOverrides, setCollapseOverrides] = useState<Record<string, boolean>>({})
  const [appliedExpandNonce, setAppliedExpandNonce] = useState<number | null>(null)
  const [appliedRevealNonce, setAppliedRevealNonce] = useState<number | null>(null)
  const boardRef = useRef<HTMLDivElement>(null)
  if (isSprintLens && expandRequest && expandRequest.nonce !== appliedExpandNonce) {
    setAppliedExpandNonce(expandRequest.nonce)
    setCollapseOverrides((current) => ({ ...current, ...Object.fromEntries(expandRequest.rowKeys.map((key) => [key, false])) }))
  }
  const [standupOrderMode, setStandupOrderMode] = useState<StandupOrderMode>('alphabetical')
  const [standupOrderKeys, setStandupOrderKeys] = useState<readonly string[] | null>(null)
  const [standupIndex, setStandupIndex] = useState(0)
  const [spokenKeys, setSpokenKeys] = useState<ReadonlySet<string>>(() => new Set())
  const qaStandupData = useMemo(() => {
    if (!standupActive || !includeQaTestersInStandup || isSprintLens) {
      return { rows: [] as BoardRowData[], itemsByRow: new Map<string, WorkItemSummary[]>() }
    }

    const testersByIdentity = new Map<string, TeamMember>()
    for (const member of qaTesters) {
      for (const key of toIdentityKeys(member)) testersByIdentity.set(key, member)
    }

    const itemsByRow = new Map<string, WorkItemSummary[]>()
    const membersByRow = new Map<string, TeamMember>()
    for (const item of qaBuckets.flatMap((bucket) => bucket.items)) {
      const member = toIdentityKeys(item.assignedTo)
        .map((key) => testersByIdentity.get(key))
        .find((candidate): candidate is TeamMember => candidate !== undefined)
      if (!member) continue

      const rowKey = `__qa_tester__:${toIdentityKeys(member)[0] ?? member.displayName.toLocaleLowerCase()}`
      membersByRow.set(rowKey, member)
      const items = itemsByRow.get(rowKey) ?? []
      items.push(item)
      itemsByRow.set(rowKey, items)
    }

    const rows = [...membersByRow].map(([key, member]): BoardRowData => ({
      key,
      label: `${member.displayName} · QA`,
      avatarUrl: member.imageUrl,
      avatarDescriptor: member.descriptor,
      memberIdentity: { displayName: member.displayName, uniqueName: member.uniqueName, imageUrl: member.imageUrl },
      isQaTester: true,
    }))
    return { rows, itemsByRow }
  }, [includeQaTestersInStandup, isSprintLens, qaBuckets, qaTesters, standupActive])

  const nextIterationPath = iterationWindow?.next?.fullName.trim().toLowerCase()
  const boardItems = useMemo(() => {
    if (isSprintLens) return workItems.filter(isSprintLensItem)
    if (!nextIterationPath) return workItems

    return workItems.filter((item) =>
      item.iterationPath?.trim().toLowerCase() !== nextIterationPath || !isUnassigned(workItemAssignees[item.id]),
    )
  }, [isSprintLens, nextIterationPath, workItemAssignees, workItems])

  const lensScope = useMemo(
    () => (isSprintLens && sprintScope?.status === 'ready'
      ? resolveSprintLensScope(boardItems, currentIterationName, sprintScope)
      : null),
    [boardItems, currentIterationName, isSprintLens, sprintScope],
  )

  // A past day redraws the current sprint from history; owners still come from the live board.
  const replayBoard = useMemo(
    () => (replayingAt === null
      ? null
      : getSprintReplayBoard({ items: boardItems, journeysByItemId, scope: lensScope, departuresByItemId, currentIterationName, at: replayingAt })),
    [boardItems, currentIterationName, departuresByItemId, journeysByItemId, lensScope, replayingAt],
  )
  const shownItems = replayBoard?.items ?? boardItems
  const shownScope = replayBoard ? replayBoard.scope : lensScope
  const shownJourneys = replayBoard?.journeysByItemId ?? journeysByItemId
  const shownHighlights = replayBoard ? NO_HIGHLIGHTS : changeHighlightsByItemId
  const shownChangeDetails = replayBoard ? undefined : changeDetailsByItemId

  const rows = useMemo<BoardRowData[]>(() => {
    if (isSprintLens) {
      return getSprintLensRows(shownItems, { currentIterationName, iterationWindow, teamIterations, scope: shownScope, rolledOverItemIds })
    }

    const hasUnassignedItems = boardItems.some((item) => isUnassigned(workItemAssignees[item.id]))
    const hasUnavailableAssignees = boardItems.some(
      (item) => workItemAssignees[item.id]?.kind === 'history-unavailable',
    )

    const memberRows = getAssignmentMemberRows(members, selectedMemberFilter).map((row): BoardRowData => ({
      ...row,
      drop: row.memberIdentity.uniqueName?.trim()
        ? { label: row.label, changes: { assignedTo: row.memberIdentity }, unchangedReason: `Already assigned to ${row.label}` }
        : { refusal: `${row.label}’s account isn’t known, so cards can’t be assigned to them here` },
    }))

    return [
      ...memberRows,
      ...(hasUnassignedItems
        ? [{
            key: '__unassigned__',
            label: 'Unassigned',
            isUnassigned: true,
            drop: { label: 'Unassigned', changes: { assignedTo: null }, unchangedReason: 'Already unassigned' },
          }]
        : []),
      ...(hasUnavailableAssignees
        ? [{
            key: '__assignee_history_unavailable__',
            label: 'Assignee unavailable',
            drop: { refusal: 'This lane holds cards whose assignee couldn’t be worked out; drop on a person or Unassigned instead' },
          }]
        : []),
      ...qaStandupData.rows.map((row): BoardRowData => ({
        ...row,
        drop: { refusal: 'Tester lanes show QA work; assign testers from the card’s menu' },
      })),
    ]
  }, [boardItems, currentIterationName, isSprintLens, iterationWindow, members, qaStandupData.rows, rolledOverItemIds, selectedMemberFilter, shownItems, shownScope, teamIterations, workItemAssignees])

  const rowLookup = useMemo(() => {
    return rows.reduce<Record<string, BoardRowData>>((acc, row) => {
      acc[row.key] = row
      return acc
    }, {})
  }, [rows])

  // The Sprint lens has no person lanes, so each card carries its developer instead.
  const ownerByItemId = useMemo(() => {
    if (!isSprintLens) {
      return undefined
    }

    const membersByName = new Map(members.map((member) => [member.displayName.trim().toLowerCase(), member]))
    const owners = new Map<number, IdentityRef>()
    const removedAssignees = sprintScope?.status === 'ready' ? sprintScope.assignees : undefined
    const entries: Array<[WorkItemSummary, ResolvedWorkItemAssignee | undefined]> = [
      ...boardItems.map((item): [WorkItemSummary, ResolvedWorkItemAssignee | undefined] => [item, workItemAssignees[item.id]]),
      ...(lensScope?.removedItems ?? []).map((item): [WorkItemSummary, ResolvedWorkItemAssignee | undefined] => [item, removedAssignees?.[item.id]]),
    ]
    for (const [item, assignee] of entries) {
      if (assignee?.kind !== 'team-member' || owners.has(item.id)) {
        continue
      }

      const member = membersByName.get(assignee.label.trim().toLowerCase())
      owners.set(item.id, member
        ? { displayName: member.displayName, uniqueName: member.uniqueName, imageUrl: member.imageUrl }
        : { displayName: assignee.label })
    }
    return owners
  }, [boardItems, isSprintLens, lensScope, members, sprintScope, workItemAssignees])

  const removalsByItemId = useMemo(
    () => (shownScope
      ? getSprintRemovals(shownScope.removedItems, departuresByItemId, { currentIterationName, iterationWindow, teamIterations })
      : undefined),
    [currentIterationName, departuresByItemId, iterationWindow, shownScope, teamIterations],
  )

  const statusEffortTotals = useMemo(
    () => getCurrentSprintEffortTotals(shownItems, currentIterationName),
    [shownItems, currentIterationName],
  )

  const columnFlows = useMemo(() => {
    if (!isSprintLens || !effortFlowPoints) {
      return null
    }
    const items = currentIterationName ? shownItems.filter((item) => item.sprintName === currentIterationName) : shownItems
    return getColumnFlows({
      points: replayingAt === null ? effortFlowPoints : getReplayFlowPoints(effortFlowPoints, replayingAt),
      items,
      journeysByItemId: shownJourneys,
      now: replayingAt ?? Date.now(),
    })
  }, [currentIterationName, effortFlowPoints, isSprintLens, replayingAt, shownItems, shownJourneys])

  const statusItemCounts = useMemo(() => {
    const counts: Record<StatusColumn, number> = {
      Blocked: 0,
      New: 0,
      Active: 0,
      Review: 0,
      Done: 0,
    }

    for (const item of shownItems) {
      counts[item.status] += 1
    }

    return counts
  }, [shownItems])

  const layout = useMemo(
    () => getBoardLayout(statusItemCounts.Blocked > 0, undefined, isSprintLens ? undefined : collapsedColumns),
    [collapsedColumns, isSprintLens, statusItemCounts.Blocked],
  )

  const cardsByCell = useMemo(() => {
    const initial = rows.reduce<Record<string, WorkItemSummary[]>>((acc, row) => {
      for (const status of STATUS_COLUMNS) {
        acc[`${row.key}:${status}`] = []
      }
      return acc
    }, {})

    for (const item of shownItems) {
      let rowKey: string
      if (isSprintLens) {
        rowKey = getSprintLensRowKey(item, { currentIterationName, scope: shownScope })
      } else {
        const assignee = workItemAssignees[item.id]
        const assigneeKey = assignee?.kind === 'team-member'
          ? assignee.label.toLowerCase()
          : assignee?.kind === 'history-unavailable'
            ? '__assignee_history_unavailable__'
            : '__unassigned__'
        rowKey = rowLookup[assigneeKey] ? assigneeKey : '__unassigned__'
      }
      const cellKey = `${rowKey}:${item.status}`

      if (!initial[cellKey]) {
        initial[cellKey] = []
      }

      initial[cellKey].push(item)
    }

    for (const [rowKey, items] of qaStandupData.itemsByRow) {
      for (const item of items) {
        const cellKey = `${rowKey}:${item.status}`
        initial[cellKey] ??= []
        initial[cellKey].push(item)
      }
    }

    if (shownScope) {
      for (const item of shownScope.removedItems) {
        const status = getRemovedCardStatus(item, departuresByItemId?.[item.id])
        // The Blocked rail is too narrow for a card, and a blocked card was mid-work when it left.
        const column = status === 'Blocked' && layout.blockedRail ? 'Active' : status
        const cellKey = `${SCOPE_REMOVED_ROW_KEY}:${column}`
        if (!initial[cellKey]) {
          initial[cellKey] = []
        }
        initial[cellKey].push(item)
      }
    }

    for (const [cellKey, cellItems] of Object.entries(initial)) {
      if (!isSprintLens && cellKey.startsWith('__unassigned__:')) {
        initial[cellKey] = getUnassignedWorkItemGroups(cellItems, teamIterations ?? []).flatMap((group) => group.items)
      } else {
        cellItems.sort(sortWorkItemsBySprintAndId)
      }
    }

    return initial
  }, [currentIterationName, departuresByItemId, isSprintLens, layout.blockedRail, qaStandupData.itemsByRow, rows, rowLookup, shownItems, shownScope, teamIterations, workItemAssignees])

  const visibleRows = useMemo(
    // Members options hide people, so they leave sprint lanes alone.
    () => isSprintLens ? rows : getVisibleBoardRows(rows, cardsByCell, changeHighlightsByItemId, {
      hideUsersWithNoActivity,
      hideUsersWithOnlyStaleDoneWork,
    }),
    [cardsByCell, changeHighlightsByItemId, hideUsersWithNoActivity, hideUsersWithOnlyStaleDoneWork, isSprintLens, rows],
  )

  // Removed cards no longer count toward the sprint, so they raise no attention.
  const liveRows = useMemo(() => visibleRows.filter((row) => !row.ghost && !row.isQaTester), [visibleRows])

  const attention = useMemo(
    () => getBoardAttention(
      liveRows,
      cardsByCell,
      shownHighlights,
      shownChangeDetails,
      ownerByItemId ? { rowMemberForItem: (item) => ownerByItemId.get(item.id), journeysByItemId: shownJourneys } : undefined,
    ),
    [cardsByCell, liveRows, ownerByItemId, shownChangeDetails, shownHighlights, shownJourneys],
  )

  // A past day's board is for looking back, so Needs attention steps aside.
  const highlightedItemIds = useMemo(
    () => (replayBoard ? null : getHighlightedItemIds(attention, cardFacet)),
    [attention, cardFacet, replayBoard],
  )

  // Lane facets count developers: the live person lanes on show.
  const personRows = useMemo(() => liveRows.filter((row) => row.memberIdentity), [liveRows])
  const laneFacetCounts = useMemo((): Record<LaneFacetKey, number> => ({
    room: personRows.filter((row) => laneMatchesFacet(lanePlan?.get(row.key)?.label ?? null, 'room')).length,
    full: personRows.filter((row) => laneMatchesFacet(lanePlan?.get(row.key)?.label ?? null, 'full')).length,
  }), [lanePlan, personRows])
  const highlightedLaneKeys = useMemo(
    () => laneFacet ? new Set(personRows.filter((row) => laneMatchesFacet(lanePlan?.get(row.key)?.label ?? null, laneFacet)).map((row) => row.key)) : null,
    [lanePlan, laneFacet, personRows],
  )

  // The lane labels are always on; a lane facet adds highlight and dim, and Can take work shows Quick assign where it applies.
  const gridRows = useMemo(() => {
    if (!lanePlan) {
      return visibleRows
    }

    return visibleRows.map((row): BoardRowData => {
      const isPerson = row.memberIdentity !== undefined && !row.isQaTester && !row.ghost
      const availability = isPerson ? getLaneAvailabilityNotes(lanePlan.get(row.key)) : []
      const matches = highlightedLaneKeys?.has(row.key) === true
      const emphasis = highlightedLaneKeys ? (matches ? 'match' : 'dim') : undefined
      return availability.length === 0 && !emphasis
        ? row
        : { ...row, availability, emphasis, revealQuickAssign: laneFacet === 'room' && matches }
    })
  }, [highlightedLaneKeys, laneFacet, lanePlan, visibleRows])

  const hasStandupSpeakers = visibleRows.some(isStandupSpeakerRow)
  // The order is fixed when standup starts, so refreshed data can't reshuffle people mid-meeting.
  if (standupActive && standupOrderKeys === null && hasStandupSpeakers) {
    setStandupOrderKeys(getStandupOrder(visibleRows, standupOrderMode, cardsByCell, attention.signalsByItemId))
    setStandupIndex(0)
    setSpokenKeys(new Set())
  } else if (!standupActive && standupOrderKeys !== null) {
    setStandupOrderKeys(null)
  }

  const standupSpeakers = useMemo(
    () => (standupActive ? resolveStandupSpeakers(standupOrderKeys ?? [], visibleRows) : []),
    [standupActive, standupOrderKeys, visibleRows],
  )
  const speakerIndex = Math.min(standupIndex, Math.max(standupSpeakers.length - 1, 0))
  const presentingRowKey = standupSpeakers[speakerIndex]?.key ?? null

  const statusMatchCounts = useMemo(() => {
    if (!highlightedItemIds) {
      return null
    }

    const counts: Record<StatusColumn, number> = { Blocked: 0, New: 0, Active: 0, Review: 0, Done: 0 }
    for (const row of liveRows) {
      for (const status of STATUS_COLUMNS) {
        for (const item of cardsByCell[`${row.key}:${status}`] ?? []) {
          if (highlightedItemIds.has(item.id)) {
            counts[status] += 1
          }
        }
      }
    }

    return counts
  }, [cardsByCell, highlightedItemIds, liveRows])

  const setCellExpanded = (cellKey: string, expanded: boolean) => {
    setExpandedCells((current) => ({
      ...current,
      [cellKey]: expanded,
    }))
  }

  const collapsedRowKeys = useMemo<ReadonlySet<string>>(
    () => new Set(visibleRows.filter((row) => collapseOverrides[row.key] ?? row.defaultCollapsed ?? false).map((row) => row.key)),
    [collapseOverrides, visibleRows],
  )

  const toggleRowCollapsed = (rowKey: string) => {
    setCollapseOverrides((current) => ({ ...current, [rowKey]: !collapsedRowKeys.has(rowKey) }))
  }

  const setAllRowsCollapsed = (collapsed: boolean) => {
    setCollapseOverrides(Object.fromEntries(visibleRows.map((row) => [row.key, collapsed])))
  }

  // Opens whatever hides each requested card: its lane, a collapsed column and a cell's Show more.
  if (revealRequest && revealRequest.nonce !== appliedRevealNonce) {
    setAppliedRevealNonce(revealRequest.nonce)
    const wanted = new Set(revealRequest.itemIds)
    const cellKeys = Object.entries(cardsByCell).filter(([, cellItems]) => cellItems.some((item) => wanted.has(item.id))).map(([cellKey]) => cellKey)
    if (cellKeys.length > 0) {
      const separators = cellKeys.map((cellKey) => cellKey.lastIndexOf(':'))
      setCollapseOverrides((current) => ({ ...current, ...Object.fromEntries(cellKeys.map((cellKey, index) => [cellKey.slice(0, separators[index]), false])) }))
      setExpandedCells((current) => ({ ...current, ...Object.fromEntries(cellKeys.map((cellKey) => [cellKey, true])) }))
      if (collapsedColumns.size > 0) setCollapsedColumns(new Set())
    }
  }
  useEffect(() => {
    if (!revealRequest) return
    const board = boardRef.current
    if (!board) return
    const cards = revealRequest.itemIds.flatMap((id) => {
      const card = board.querySelector<HTMLElement>(`[data-card-id="${id}"]`)
      return card ? [card] : []
    })
    if (cards.length === 0) return
    const scroller = cards[0]
    if (typeof scroller.scrollIntoView === 'function') scroller.scrollIntoView({ block: 'center', inline: 'nearest' })
    // A plain outline with no animation, so reduced motion needs no special case.
    const marked = cards.map((card) => ({ card, outline: card.style.outline, offset: card.style.outlineOffset }))
    for (const { card } of marked) {
      card.style.outline = '2px solid var(--stratakit-color-border-accent-strong)'
      card.style.outlineOffset = '2px'
    }
    const timer = window.setTimeout(() => {
      for (const { card, outline, offset } of marked) {
        card.style.outline = outline
        card.style.outlineOffset = offset
      }
    }, REVEAL_OUTLINE_MS)
    return () => {
      window.clearTimeout(timer)
      for (const { card, outline, offset } of marked) {
        card.style.outline = outline
        card.style.outlineOffset = offset
      }
    }
    // Only a new request reveals; later renders of the same request leave the board alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealRequest?.nonce])

  const goToSpeaker = (index: number) => {
    if (index === speakerIndex) {
      return
    }

    const leaving = standupSpeakers[speakerIndex]
    if (leaving) {
      setSpokenKeys((current) => new Set(current).add(leaving.key))
    }

    if (index >= standupSpeakers.length) {
      onStandupEnd?.()
      return
    }

    setStandupIndex(Math.max(0, index))
  }

  const changeStandupOrder = (mode: StandupOrderMode) => {
    setStandupOrderMode(mode)
    setStandupOrderKeys(hasStandupSpeakers ? getStandupOrder(visibleRows, mode, cardsByCell, attention.signalsByItemId) : null)
    setStandupIndex(0)
    setSpokenKeys(new Set())
  }

  let content: ReactNode

  if (!patConfigured) {
    content = (
      <Typography variant="body-sm" color="text.secondary">
        Open Settings and add your Azure DevOps PAT to load board data.
      </Typography>
    )
  } else if (isLoading) {
    content = (
      <KanbanBoardLoadingState
        layout={LOADING_LAYOUT}
        columns={STATUS_COLUMNS}
        message="Loading board data..."
        detail="Fetching team members, work items, and pull requests."
      />
    )
  } else if (membersError && !isSprintLens) {
    content = <AdoErrorNotice title="Unable to load team members" message={membersError} />
  } else if (workItemsError) {
    content = <AdoErrorNotice title="Unable to load work items" message={workItemsError} />
  } else if (assigneesError && !isSprintLens) {
    content = <AdoErrorNotice title="Unable to resolve work item assignees" message={assigneesError} />
  } else if (boardItems.length === 0 && qaStandupData.itemsByRow.size === 0 && (isSprintLens || !quickAssign)) {
    content = (
      <Typography role="status" variant="body-sm" color="text.secondary" sx={{ p: 2 }}>
        No cards match the current filters. Try adjusting the quick filter or member selection.
      </Typography>
    )
  } else if (replayBoard && rows.length === 0) {
    content = (
      <Typography role="status" variant="body-sm" color="text.secondary" sx={{ p: 2 }}>
        No cards on the board have history for this day.
      </Typography>
    )
  } else {
    content = !isSprintLens && rows.length > 0 && visibleRows.length === 0 ? (
      <Typography role="status" variant="body-sm" color="text.secondary" sx={{ p: 2 }}>
        All rows are hidden by the Members options. Try adjusting them in Development options.
      </Typography>
    ) : (
      <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        {replayBoard ? null : (
          <AttentionBar
            facetCounts={{ ...attention.facetCounts, ...laneFacetCounts }}
            totalItems={laneFacet ? personRows.length : attention.totalCards}
            activeFacet={attentionFacet}
            highlightedCount={laneFacet ? highlightedLaneKeys?.size ?? 0 : highlightedItemIds?.size ?? 0}
            onChange={setSelectedFacet}
            facets={isSprintLens ? SPRINT_ATTENTION_FACETS : lanePlan ? PEOPLE_FACETS_WITH_LANES : PEOPLE_ATTENTION_FACETS}
          />
        )}
        <Box sx={{ flex: '1 1 auto', minHeight: 0 }}>
          <KanbanBoardGrid
            quickAssign={isSprintLens ? undefined : quickAssign}
            layout={layout}
            rows={gridRows}
            cardsByCell={cardsByCell}
            expandedCells={expandedCells}
            currentIterationName={currentIterationName}
            statusItemCounts={statusItemCounts}
            statusEffortTotals={statusEffortTotals}
            onSetCellExpanded={setCellExpanded}
            changeHighlightsByItemId={shownHighlights}
            changeDetailsByItemId={shownChangeDetails}
            compactCards={compactCards}
            rolledOverItemIds={rolledOverItemIds}
            highlightedItemIds={highlightedItemIds}
            statusMatchCounts={statusMatchCounts}
            signalsByItemId={replayBoard ? undefined : attention.signalsByItemId}
            collapsedColumns={isSprintLens ? undefined : collapsedColumns}
            onToggleColumnCollapsed={isSprintLens ? undefined : (status) => setCollapsedColumns((current) => {
              const next = new Set(current)
              if (next.has(status)) next.delete(status)
              else next.add(status)
              return next
            })}
            collapsedRowKeys={collapsedRowKeys}
            // Standup decides which lane is open, so manual collapsing pauses until it ends.
            onToggleRowCollapsed={presentingRowKey ? undefined : toggleRowCollapsed}
            onSetAllRowsCollapsed={presentingRowKey ? undefined : setAllRowsCollapsed}
            presentingRowKey={presentingRowKey}
            cornerLabel={isSprintLens ? (lensScope ? 'Scope' : 'Sprint') : undefined}
            ownerByItemId={ownerByItemId}
            removalsByItemId={removalsByItemId}
            journeysByItemId={isSprintLens ? shownJourneys : undefined}
            columnFlows={columnFlows}
            cardsAsOf={replayingAt ?? undefined}
          />
        </Box>
      </Box>
    )
  }

  return (
    <Box ref={boardRef} sx={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {standupActive ? (
        <StandupPresenterBar
          speakers={standupSpeakers}
          currentIndex={speakerIndex}
          spokenKeys={spokenKeys}
          orderMode={standupOrderMode}
          onOrderModeChange={changeStandupOrder}
          onGoTo={goToSpeaker}
          onEnd={() => onStandupEnd?.()}
        />
      ) : null}
      <Box sx={{ flex: '1 1 auto', minHeight: 0 }}>{content}</Box>
    </Box>
  )
})
