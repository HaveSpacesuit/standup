import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  IconButton,
  MenuItem,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TableSortLabel,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material'
import type { SxProps, Theme } from '@mui/material/styles'
import { Icon } from '@stratakit/mui'
import svgAdd from '@stratakit/icons/add.svg'
import svgClock from '@stratakit/icons/clock.svg'
import svgCloudSync from '@stratakit/icons/cloud-sync.svg'
import svgFind from '@stratakit/icons/find.svg'
import svgHourglass from '@stratakit/icons/hourglass.svg'
import svgInbox from '@stratakit/icons/inbox.svg'
import svgSettings from '@stratakit/icons/settings.svg'
import svgTable from '@stratakit/icons/table.svg'
import svgWindowPopout from '@stratakit/icons/window-popout.svg'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { SavedQueryColumn, SavedQueryResults, SavedQuerySummary, SavedQueryWorkItem, SavedQueryWorkItemLink } from '../../../ado/savedQueriesApi'
import type { TeamProfile } from '../../../appSettings'
import { parseSavedQueryReference } from '../../../ado/savedQueriesApi'
import {
  DEFAULT_SAVED_QUERY_OPTIONS,
  loadSavedQueryOptions,
  recordSavedQueryVisit,
  loadPinnedQueryIds,
  markSavedQuerySeen,
  savePinnedQueryIds,
  saveSavedQueryOptions,
  type SavedQueryOptions,
} from '../utils/savedQueries'
import { useRememberedView } from '../hooks/useRememberedView'
import { createWorkItemPreviewSource, useWorkItemPreview } from '../hooks/useWorkItemPreview'
import { isPreviewRowClick, usePreviewPanelWidth, usePreviewSelection } from '../hooks/usePreviewPanel'
import { PageToolbar } from '../components/PageToolbar'
import { QuickFilterField } from '../components/QuickFilterField'
import { SelectMenuSeparator, TeamToolbarControls } from '../components/TeamToolbarControls'
import { SyncStatus } from '../components/SyncStatus'
import { WorkItemActions, EditableFieldButton } from '../components/WorkItemActions'
import { getEditableRowProps, useWorkItemEditing } from '../components/workItemEditingContext'
import { WorkItemTitle } from '../components/WorkItemTitle'
import { CreatedAge, NotSet, PersonLabel, StateLabel } from '../components/WorkItemFields'
import { AppTooltip } from '../components/AppTooltip'
import { PreviewToggleButton, WorkItemPreviewDetails, WorkItemPreviewPanel } from '../components/WorkItemPreviewPanel'
import { previewPanelId, revealPreviewToggles } from '../components/workItemPreviewDisplay'
import { visuallyHiddenSx } from '../components/developmentCardDisplay'
import { METER_TRACK_COLOR, dimmedRowsSx, stickyHeadCellSx, workItemTitleCellSx, workItemTitleRowSx } from '../components/workItemTableDisplay'
import { AttentionBar, type AttentionBarFacet } from '../components/AttentionBar'
import { useAutoRefresh } from '../hooks/useAutoRefresh'
import { useTeamDataSyncedAt } from '../hooks/useTeamDataSyncedAt'
import type { AutoRefreshOptions } from '../utils/autoRefresh'
import { daysSinceActivity, getWaitingTagMatches, isActivityWithinDays, isQuietActivity } from '../utils/savedQueryActivity'
import { formatCreatedDate } from '../utils/backlogValue'
import { formatDayCount } from '../utils/sprintDates'
import { readStringSelectValue } from '../utils/selectValues'
import svgArrowUp from '@stratakit/icons/arrow-up.svg'
import svgArrowDown from '@stratakit/icons/arrow-down.svg'

type Props = {
  patConfigured: boolean
  autoRefresh: AutoRefreshOptions
  queryEngine: AdoQueryEngine | null
  teamOptions: TeamProfile[]
  selectedTeamId: string
  onTeamChange: (id: string) => void
  teamManagementUrl: string
  quickFilterInputRef: RefObject<HTMLInputElement | null>
  rememberLastView: boolean
}
const QUERY_VIEWS = ['inbox', 'table'] as const
type QueryView = (typeof QUERY_VIEWS)[number]
const QUERIES_PREVIEW_PANEL_ID = previewPanelId('queries')
const SORT_DESCRIPTION_ID = 'queries-sort-description'
/** Select value of the query picker's "Add query" entry; picking it opens the Add dialog instead of switching queries. */
const ADD_QUERY_VALUE = '__add-query__'
type SignalKey = 'new' | 'quiet' | 'nolink' | 'wait' | 'week'
const ITEM_NOUN = ['work item', 'work items'] as const
const WEEK_DAYS = 7
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
// The query's date columns read as durations, like Age on the Backlog and Triage tables.
const COLUMN_HEADINGS: Record<string, string> = { 'System.CreatedDate': 'Age', 'System.ChangedDate': 'Last change' }
// Like the Backlog and Triage tables, the columns have fixed widths so they hold still as rows come and go: the Work item
// column takes the spare width and wraps its title, and the table scrolls sideways only once it is narrower than that.
const TITLE_COLUMN_MIN_WIDTH = 360
// Columns the app draws itself take the Backlog and Triage widths, with room for the sort arrow.
const COLUMN_WIDTHS: Record<string, number> = {
  'System.AssignedTo': 176,
  'System.State': 128,
  'System.CreatedDate': 88,
  'System.ChangedDate': 136,
  'Microsoft.VSTS.Common.Priority': 104,
  'Microsoft.VSTS.Common.Severity': 128,
  'Microsoft.VSTS.Scheduling.Effort': 96,
}
// Any other column fits its longest value up to a cap and wraps beyond it, and its header wraps between words. Text
// widths are estimated from character counts: prose averages about 7px a character, but IDs and capitals reach 9px, so
// the longest unbroken word of a value or the header is sized generously to keep it on one line.
const TEXT_COLUMN_MIN_WIDTH = 96
const TEXT_COLUMN_MAX_WIDTH = 240
const AVERAGE_CHARACTER_WIDTH = 7.5
const WIDE_CHARACTER_WIDTH = 9
const SORT_ARROW_WIDTH = 20
const CELL_PADDING = 32
// Short values kept to one line; the State badge truncates within its column instead.
const NO_WRAP_COLUMNS = new Set(['System.State', 'System.CreatedDate', 'System.ChangedDate'])
const noWrapCellSx: SxProps<Theme> = { whiteSpace: 'nowrap' }
const wrapCellSx: SxProps<Theme> = { overflowWrap: 'anywhere' }
const sortLabelSx: SxProps<Theme> = { whiteSpace: 'normal', overflowWrap: 'anywhere' }
// Like the Backlog's rows: a click previews the row, its buttons show while it is hovered, focused or previewed, and the
// arrows scroll it clear of the sticky header.
const tableSx: SxProps<Theme> = {
  tableLayout: 'fixed',
  ...dimmedRowsSx,
  ...revealPreviewToggles('& > tbody > tr'),
  '& > tbody > tr[data-preview-id]': { cursor: 'pointer', scrollMarginTop: 40 },
}
const previewLayoutSx = { flex: 1, minHeight: 0, display: 'flex' } as const
const gonePromptSx: SxProps<Theme> = { m: 0, mt: 1.75, fontSize: 13, color: 'text.secondary' }
const ATTENTION_TEXT = 'var(--stratakit-color-text-attention-base)'
const quietSx: SxProps<Theme> = { color: ATTENTION_TEXT, fontWeight: 600 }
const titleStackSx: SxProps<Theme> = { display: 'grid', justifyItems: 'start', gap: 0.5, minWidth: 0 }
const openQuerySx = { flexShrink: 0, whiteSpace: 'nowrap' } as const
const groupHeadingSx: SxProps<Theme> = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 1.5 }
// The row's signals read like the Triage table's reason chips: filled, square-cornered labels under the title, so they
// read as the row's status rather than as more tags.
const signalListSx: SxProps<Theme> = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: 0.5,
  m: 0,
  p: 0,
  listStyle: 'none',
  '& > li': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 0.5,
    height: 20,
    pl: 0.625,
    pr: 0.875,
    borderRadius: 1,
    fontSize: 11,
    bgcolor: METER_TRACK_COLOR,
    color: 'text.secondary',
    whiteSpace: 'nowrap',
    cursor: 'help',
  },
  '& > li.quiet': quietSx,
}
const signalIconStyle = { width: 12, height: 12, flexShrink: 0 }
const quietIconStyle = { ...signalIconStyle, color: 'var(--stratakit-color-icon-attention-base)' }
// Like the Backlog's tier headers: the group's share of the highlighted rows, in the accent color unless it has none.
const matchCountSx: SxProps<Theme> = {
  color: 'var(--stratakit-color-text-accent-strong)',
  fontWeight: 600,
  '&[data-none]': { color: 'text.secondary', fontWeight: 400 },
}

/** The Signals bar's chips, in bar order; Waiting is offered once the query's options name waiting tags. */
function getSignalFacets(quietThresholdDays: number, waitingTags: readonly string[]): AttentionBarFacet<SignalKey>[] {
  const facets: AttentionBarFacet<SignalKey>[] = [
    { key: 'new', label: 'New', tone: 'info', description: 'Not in this query on your last visit from an earlier day.' },
    {
      key: 'quiet',
      label: `Quiet ${quietThresholdDays}d+`,
      tone: 'attention',
      description: `No change in ${formatDays(quietThresholdDays)} or more, unless it has a waiting tag. Change the days in Query options.`,
    },
    { key: 'nolink', label: 'No linked work', tone: 'attention', description: 'No links to other work items.' },
  ]
  if (waitingTags.length) {
    facets.push({
      key: 'wait',
      label: 'Waiting',
      tone: 'info',
      description: `Tagged ${waitingTags.map((tag) => `“${tag}”`).join(' or ')}: waiting on someone else. Change the tags in Query options.`,
    })
  }
  facets.push({ key: 'week', label: 'Touched this week', tone: 'positive', description: `Changed in the last ${WEEK_DAYS} days.` })
  return facets
}

function MatchCount({ count }: { count: number }) {
  return (
    <Box component="span" data-none={count === 0 ? '' : undefined} sx={matchCountSx}>
      {' · '}
      {count} match
    </Box>
  )
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

function queryColumnValue(item: SavedQueryWorkItem, referenceName: string): unknown {
  switch (referenceName) {
    case 'System.Id': return item.id
    case 'System.Title': return item.title
    case 'System.State': return item.state
    case 'System.AssignedTo': return item.assignedTo
    case 'System.CreatedDate': return item.createdAt
    case 'System.ChangedDate': return item.recentActivityAt
    case 'System.IterationPath': return item.iterationPath
    case 'System.WorkItemType': return item.workItemType
    case 'Microsoft.VSTS.Common.Priority': return item.priority
    case 'Microsoft.VSTS.Common.Severity': return item.severity
    case 'Microsoft.VSTS.Scheduling.Effort': return item.effort
    default: return item.queryFields[referenceName]
  }
}

function columnHeading(column: SavedQueryColumn): string {
  return COLUMN_HEADINGS[column.referenceName] ?? column.name
}

const formatDays = (days: number) => `${days} ${days === 1 ? 'day' : 'days'}`
const describeQuiet = (thresholdDays: number) => `Quiet: no change in ${formatDays(thresholdDays)} or more`

function columnTip(referenceName: string, quietThresholdDays: number): string | undefined {
  if (referenceName === 'System.CreatedDate') return 'Time since the work item was created.'
  if (referenceName === 'System.ChangedDate') {
    return `Time since the work item last changed. It turns amber after ${formatDays(quietThresholdDays)} without a change, unless it has a waiting tag.`
  }
  return undefined
}

/** Time since the item last changed, such as "12d", amber once it is quiet; screen readers read the date instead. */
function LastChange({ changedAt, quiet, quietThresholdDays }: { changedAt: string | undefined; quiet: boolean; quietThresholdDays: number }) {
  const days = daysSinceActivity(changedAt)
  if (changedAt === undefined || days === null) return <NotSet />
  const changed = `Changed ${formatCreatedDate(changedAt)}`
  const description = quiet ? `${changed}. ${describeQuiet(quietThresholdDays)}.` : changed
  return (
    <AppTooltip title={description} describeChild>
      <Box component="time" dateTime={changedAt} sx={quiet ? quietSx : undefined}>
        <span aria-hidden="true">{formatDayCount(days)}</span>
        <Box component="span" sx={visuallyHiddenSx}>{description}</Box>
      </Box>
    </AppTooltip>
  )
}

/**
 * What to notice about the row, under its title: new to the query (where the view does not already group it), waiting
 * on someone else, and quiet when the Last change column that would turn amber is hidden.
 */
function QuerySignals({ item, isNew, waitingTags, quiet, quietThresholdDays }: {
  item: SavedQueryWorkItem
  isNew: boolean
  waitingTags: readonly string[]
  quiet: boolean
  quietThresholdDays: number
}) {
  if (!isNew && !waitingTags.length && !quiet) return null
  const quietDays = quiet ? daysSinceActivity(item.recentActivityAt) : null
  const changed = item.recentActivityAt ? `Changed ${formatCreatedDate(item.recentActivityAt)}. ` : ''
  return (
    <Box component="ul" role="list" aria-label="Signals" sx={signalListSx}>
      {isNew ? (
        <AppTooltip title="Not in this query on your last visit from an earlier day." describeChild>
          <li><Icon href={svgInbox} alt="" style={signalIconStyle} />New</li>
        </AppTooltip>
      ) : null}
      {waitingTags.length ? (
        <AppTooltip
          title={`Tagged ${waitingTags.map((tag) => `“${tag}”`).join(', ')}: waiting on someone else, so it is not flagged as quiet.`}
          describeChild
        >
          <li><Icon href={svgHourglass} alt="" style={signalIconStyle} />Waiting</li>
        </AppTooltip>
      ) : null}
      {quietDays !== null ? (
        <AppTooltip title={`${changed}${describeQuiet(quietThresholdDays)}.`} describeChild>
          <li className="quiet">
            <Icon href={svgClock} alt="" style={quietIconStyle} />
            <span aria-hidden="true">Quiet {formatDayCount(quietDays)}</span>
            <Box component="span" sx={visuallyHiddenSx}>{`Quiet: no change in ${formatDays(quietDays)}`}</Box>
          </li>
        </AppTooltip>
      ) : null}
    </Box>
  )
}

function displayValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return value.map(displayValue).join(', ')
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>
    return typeof record.displayName === 'string' ? record.displayName : JSON.stringify(value)
  }
  return String(value)
}

function renderQueryCell(item: SavedQueryWorkItem, column: SavedQueryColumn, team: TeamProfile) {
  const field = column.referenceName
  if (field === 'System.Id' || field === 'System.Title') {
    return <WorkItemTitle item={{ ...item, workItemUrl: item.workItemUrl ?? linkUrl(team.orgName, team.projectName, item.id) }} editableTags compact={false} />
  }
  if (field === 'System.State') {
    return <EditableFieldButton item={item} field="state"><StateLabel state={item.state} /></EditableFieldButton>
  }
  if (field === 'System.AssignedTo') {
    return <EditableFieldButton item={item} field="assignedTo"><PersonLabel person={item.assignedTo} emptyLabel="Unassigned" /></EditableFieldButton>
  }
  if (field === 'System.CreatedDate') return <CreatedAge createdAt={item.createdAt} />
  if (field === 'System.IterationPath') {
    return <EditableFieldButton item={item} field="iterationPath">{item.iterationPath || '—'}</EditableFieldButton>
  }
  if (field === 'Microsoft.VSTS.Common.Priority') {
    return <EditableFieldButton item={item} field="priority">{displayValue(item.priority)}</EditableFieldButton>
  }
  if (field === 'Microsoft.VSTS.Common.Severity') {
    return <EditableFieldButton item={item} field="severity">{displayValue(item.severity)}</EditableFieldButton>
  }
  if (field === 'Microsoft.VSTS.Scheduling.Effort') {
    return <EditableFieldButton item={item} field="effort">{displayValue(item.effort)}</EditableFieldButton>
  }
  if (field === 'System.WorkItemType') return item.workItemType || '—'
  if (field === 'System.AreaPath') return displayValue(item.queryFields[field])
  return displayValue(queryColumnValue(item, field))
}

/** The column's fixed width, or undefined for the Work item column, which takes the spare width. */
function getColumnWidth(column: SavedQueryColumn, items: readonly SavedQueryWorkItem[]): number | undefined {
  if (column.referenceName === 'System.Title') return undefined
  const known = COLUMN_WIDTHS[column.referenceName]
  if (known) return known
  const longestWord = (text: string) => Math.max(0, ...text.split(/\s+/).map((word) => word.length))
  let content = longestWord(columnHeading(column)) * WIDE_CHARACTER_WIDTH + SORT_ARROW_WIDTH
  for (const item of items) {
    const value = displayValue(queryColumnValue(item, column.referenceName))
    content = Math.max(content, value.length * AVERAGE_CHARACTER_WIDTH, longestWord(value) * WIDE_CHARACTER_WIDTH)
  }
  const width = Math.ceil((content + CELL_PADDING) / 8) * 8
  return Math.min(TEXT_COLUMN_MAX_WIDTH, Math.max(TEXT_COLUMN_MIN_WIDTH, width))
}

function getCellSx(referenceName: string): SxProps<Theme> {
  if (referenceName === 'System.Title') return workItemTitleCellSx
  return NO_WRAP_COLUMNS.has(referenceName) ? noWrapCellSx : wrapCellSx
}

function getVisibleColumns(columns: SavedQueryColumn[], options: SavedQueryOptions): SavedQueryColumn[] {
  const result: SavedQueryColumn[] = []
  let titleAdded = false
  for (const column of columns) {
    // The Work item column already shows each item's tags beside its title.
    if (column.referenceName === 'System.Tags') continue
    if (column.referenceName === 'System.Id' || column.referenceName === 'System.Title') {
      if (!titleAdded) {
        result.push({ name: 'Work item', referenceName: 'System.Title' })
        titleAdded = true
      }
    } else {
      result.push(column)
    }
  }
  if (!titleAdded) result.unshift({ name: 'Work item', referenceName: 'System.Title' })
  const order = new Map(options.columnOrder.map((field, index) => [field, index]))
  return result
    .filter((column) => column.referenceName === 'System.Title' || !options.hiddenColumns.includes(column.referenceName))
    .sort((left, right) => (order.get(left.referenceName) ?? Number.MAX_SAFE_INTEGER)
      - (order.get(right.referenceName) ?? Number.MAX_SAFE_INTEGER))
}

function compareValues(left: unknown, right: unknown, referenceName: string): number {
  const numeric = referenceName === 'System.Id'
    || referenceName === 'Microsoft.VSTS.Common.Priority'
    || referenceName === 'Microsoft.VSTS.Scheduling.Effort'
  const date = referenceName.endsWith('Date')
  if (numeric || date) {
    const toNumber = (value: unknown) => date ? Date.parse(String(value ?? '')) : Number(value)
    const a = toNumber(left)
    const b = toNumber(right)
    if (!Number.isFinite(a)) return Number.isFinite(b) ? -1 : 0
    if (!Number.isFinite(b)) return 1
    return a - b
  }
  return collator.compare(displayValue(left), displayValue(right))
}

export function QueriesPage(props: Props) {
  const team = props.teamOptions.find((option) => option.id === props.selectedTeamId)
  const editing = useWorkItemEditing()
  const orgName = team?.orgName ?? ''
  const projectName = team?.projectName ?? ''
  const [pins, setPins] = useState<string[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [query, setQuery] = useState<SavedQueryResults | null>(null)
  const [queryNames, setQueryNames] = useState<Record<string, string>>({})
  const [queryNamesError, setQueryNamesError] = useState<string | null>(null)
  const [items, setItems] = useState<SavedQueryWorkItem[]>([])
  const [options, setOptions] = useState<SavedQueryOptions>({ ...DEFAULT_SAVED_QUERY_OPTIONS })
  const [draftOptions, setDraftOptions] = useState<SavedQueryOptions>({ ...DEFAULT_SAVED_QUERY_OPTIONS })
  const [optionsOpen, setOptionsOpen] = useState(false)
  const [optionsError, setOptionsError] = useState<string | null>(null)
  const [newIds, setNewIds] = useState<Set<number>>(() => new Set())
  // Each row's links, for No linked work, with the rows that read covered: rows a refresh adds are uncounted until read.
  const [links, setLinks] = useState<{ byItem: Record<number, SavedQueryWorkItemLink[]>; ids: ReadonlySet<number> } | null>(null)
  const [linksNonce, setLinksNonce] = useState(0)
  const [loading, setLoading] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [storageError, setStorageError] = useState<string | null>(null)
  const [linkError, setLinkError] = useState<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [reference, setReference] = useState('')
  const [dialogError, setDialogError] = useState<string | null>(null)
  const [searchText, setSearchText] = useState('')
  const [searchResults, setSearchResults] = useState<SavedQuerySummary[]>([])
  const [searchOutcome, setSearchOutcome] = useState<{ search: string; hasMore: boolean } | null>(null)
  const [searching, setSearching] = useState(false)
  const [filter, setFilter] = useState('')
  const [activeSignal, setActiveSignal] = useState<SignalKey | null>(null)
  const [sortField, setSortField] = useState<string | null>(null)
  const [sortDescending, setSortDescending] = useState(false)
  const [showEarlier, setShowEarlier] = useState(false)
  const canLoad = props.patConfigured && Boolean(props.queryEngine && team)
  const { syncedAt, markRefreshRequested } = useTeamDataSyncedAt({
    teamId: team && selectedId ? team.id : '',
    isLoading: loading,
    failed: Boolean(error),
  })
  const [view, setView] = useRememberedView<QueryView>('queries', QUERY_VIEWS, props.rememberLastView)
  const refreshQuery = () => {
    markRefreshRequested()
    setReloadNonce((current) => current + 1)
  }
  useAutoRefresh({
    options: props.autoRefresh,
    active: canLoad && Boolean(selectedId),
    scope: `${team?.id ?? ''}:queries:${selectedId}`,
    syncedAt,
    isLoading: loading,
    onRefresh: refreshQuery,
  })

  useEffect(() => {
    try {
      setPins(team ? loadPinnedQueryIds(team) : [])
      setStorageError(null)
    } catch (cause) {
      setStorageError(cause instanceof Error ? cause.message : 'Pinned queries could not be read from browser storage.')
    }
    setItems([])
    setQuery(null)
    setSelectedId('')
  }, [team, orgName, projectName])

  useEffect(() => {
    if (!selectedId || !pins.includes(selectedId)) setSelectedId(pins[0] ?? '')
  }, [pins, selectedId])

  // The signal, sort and links belong to one query's results; a refresh of the same query keeps them, like the Backlog.
  useEffect(() => {
    setActiveSignal(null)
    setSortField(null)
    setSortDescending(false)
    setShowEarlier(false)
    setLinks(null)
    setLinkError(null)
  }, [team, selectedId])

  useEffect(() => {
    if (!props.queryEngine || !team || !pins.length) {
      setQueryNames({})
      setQueryNamesError(null)
      return undefined
    }
    let active = true
    const controller = new AbortController()
    setQueryNamesError(null)
    props.queryEngine.getSavedQueryNames(team, pins, controller.signal).then((result) => {
      if (!active) return
      setQueryNames(result.names)
      setQueryNamesError(result.error)
    }, (cause: unknown) => {
      if (active && !isAbortError(cause)) {
        setQueryNames({})
        setQueryNamesError(cause instanceof Error ? cause.message : 'Pinned query names could not be loaded.')
      }
    })
    return () => {
      active = false
      controller.abort()
    }
  }, [props.queryEngine, team, pins])

  useEffect(() => {
    if (!team || !selectedId) {
      setOptions({ ...DEFAULT_SAVED_QUERY_OPTIONS })
      return
    }
    try {
      setOptions(loadSavedQueryOptions(orgName, projectName, selectedId))
      setStorageError(null)
    } catch (cause) {
      setStorageError(cause instanceof Error ? cause.message : 'Saved query options could not be read.')
      setOptions({ ...DEFAULT_SAVED_QUERY_OPTIONS })
    }
  }, [team, orgName, projectName, selectedId])

  useEffect(() => {
    if (!props.queryEngine || !team || !selectedId) {
      setLoading(false)
      setItems([])
      setQuery(null)
      return
    }
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    props.queryEngine.getSavedQueryResults(team, selectedId, controller.signal).then((result) => {
      if (controller.signal.aborted) return
      setQuery(result)
      setItems(result.items)
      try {
        const visit = recordSavedQueryVisit(orgName, projectName, selectedId, result.items.map((item) => item.id))
        setNewIds(new Set(visit.newIds))
      } catch (cause) {
        setStorageError(cause instanceof Error ? cause.message : 'Daily query history could not be saved.')
        setNewIds(new Set())
      }
    }, (cause: unknown) => {
      if (!controller.signal.aborted && !isAbortError(cause)) {
        setError(cause instanceof Error ? cause.message : 'The saved query could not be loaded.')
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [props.queryEngine, team, selectedId, orgName, projectName, reloadNonce])

  useEffect(() => {
    if (!props.queryEngine) return undefined
    return props.queryEngine.subscribeWorkItemPatches((patch) => {
      setItems((current) => current.map((item) => {
        if (item.id !== patch.id || item.workItemUrl?.toLowerCase() !== patch.workItemUrl.toLowerCase()) return item
        const next: SavedQueryWorkItem = {
          ...item,
          title: patch.fields.title,
          assignedTo: patch.fields.assignedTo,
          iterationPath: patch.fields.iterationPath,
          state: patch.fields.state ?? item.state,
          tags: patch.fields.tags,
          priority: patch.fields.priority,
          severity: patch.fields.severity,
          effort: patch.fields.effort,
          recentActivityAt: patch.changedAt ?? item.recentActivityAt,
          queryFields: {
            ...item.queryFields,
            'System.Title': patch.fields.title,
            'System.AssignedTo': patch.fields.assignedTo,
            'System.IterationPath': patch.fields.iterationPath,
            'System.State': patch.fields.state ?? item.state,
            'System.Tags': patch.fields.tags.join('; '),
            'Microsoft.VSTS.Common.Priority': patch.fields.priority,
            'Microsoft.VSTS.Common.Severity': patch.fields.severity,
            'Microsoft.VSTS.Scheduling.Effort': patch.fields.effort,
            'System.ChangedDate': patch.changedAt ?? item.queryFields['System.ChangedDate'],
          },
        }
        return next
      }))
    })
  }, [props.queryEngine])

  // No linked work counts from each row's links, read in the background once the results arrive. A refresh keeps the
  // links already read until the new read lands.
  useEffect(() => {
    const engine = props.queryEngine
    if (!engine || !team || !query) return undefined
    const ids = query.items.map((item) => item.id)
    if (!ids.length) {
      setLinks({ byItem: {}, ids: new Set() })
      return undefined
    }
    const controller = new AbortController()
    setLinkError(null)
    engine.getSavedQueryLinks(team, ids, controller.signal).then((byItem) => {
      if (!controller.signal.aborted) setLinks({ byItem, ids: new Set(ids) })
    }, (cause: unknown) => {
      if (!controller.signal.aborted && !isAbortError(cause)) {
        setLinkError(cause instanceof Error ? cause.message : 'Linked work could not be loaded.')
      }
    })
    return () => controller.abort()
  }, [props.queryEngine, team, query, linksNonce])

  // A row's links change through its actions menu, which saves the item; re-read that row's links so No linked work
  // stays current without a refresh.
  useEffect(() => {
    const engine = props.queryEngine
    if (!engine || !team || !query) return undefined
    const controller = new AbortController()
    const unsubscribe = engine.subscribeWorkItemPatches((patch) => {
      if (patch.preview || patch.bulk) return
      const listed = query.items.some((item) =>
        item.id === patch.id && item.workItemUrl?.toLowerCase() === patch.workItemUrl.toLowerCase())
      if (!listed) return
      engine.getSavedQueryLinks(team, [patch.id], controller.signal).then((byItem) => {
        if (controller.signal.aborted) return
        setLinks((current) => current?.ids.has(patch.id)
          ? { ...current, byItem: { ...current.byItem, [patch.id]: byItem[patch.id] ?? [] } }
          : current)
      }, () => {
        // The row keeps the links read before; the next refresh reads them again.
      })
    })
    return () => {
      controller.abort()
      unsubscribe()
    }
  }, [props.queryEngine, team, query])

  const previewSource = useMemo(() => props.queryEngine && team
    ? createWorkItemPreviewSource(props.queryEngine, team, `${team.id}:queries`)
    : null, [props.queryEngine, team])
  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])
  // One read of each row's waiting tags and quietness, shared by the filters, their counts and the rows.
  const itemSignals = useMemo(() => {
    const now = Date.now()
    return new Map(items.map((item) => {
      const waitingTags = getWaitingTagMatches(item.tags, options.waitingTags)
      const quiet = isQuietActivity(item.recentActivityAt, options.quietThresholdDays, waitingTags.length > 0, now)
      return [item.id, { waitingTags, quiet }]
    }))
  }, [items, options.waitingTags, options.quietThresholdDays])
  const hasSignal = useCallback((item: SavedQueryWorkItem, signal: SignalKey): boolean => {
    switch (signal) {
      case 'new': return newIds.has(item.id)
      case 'quiet': return itemSignals.get(item.id)?.quiet ?? false
      case 'nolink': return Boolean(links?.ids.has(item.id)) && !links?.byItem[item.id]?.length
      case 'wait': return Boolean(itemSignals.get(item.id)?.waitingTags.length)
      case 'week': return isActivityWithinDays(item.recentActivityAt, WEEK_DAYS)
    }
  }, [newIds, itemSignals, links])
  // Like the Backlog, the quick filter narrows the rows and a signal only highlights among them.
  const filteredItems = useMemo(() => {
    const needle = filter.trim().toLocaleLowerCase()
    if (!needle) return items
    return items.filter((item) =>
      `${item.id} ${item.title} ${item.state ?? ''} ${item.workItemType ?? ''} ${(item.tags ?? []).join(' ')}`
        .toLocaleLowerCase().includes(needle))
  }, [items, filter])
  const signalFacets = useMemo(
    () => getSignalFacets(options.quietThresholdDays, options.waitingTags),
    [options.quietThresholdDays, options.waitingTags],
  )
  // A signal the options no longer offer, such as Waiting once its tags are removed, stops highlighting.
  const activeFacet = signalFacets.some((facet) => facet.key === activeSignal) ? activeSignal : null
  const signalCounts = useMemo(() => {
    const counts: Record<SignalKey, number | null> = { new: 0, quiet: 0, nolink: 0, wait: 0, week: 0 }
    for (const facet of signalFacets) counts[facet.key] = filteredItems.filter((item) => hasSignal(item, facet.key)).length
    if (!links || filteredItems.some((item) => !links.ids.has(item.id))) counts.nolink = null
    return counts
  }, [signalFacets, filteredItems, hasSignal, links])
  const highlightedIds = useMemo(
    () => (activeFacet ? new Set(filteredItems.filter((item) => hasSignal(item, activeFacet)).map((item) => item.id)) : null),
    [activeFacet, filteredItems, hasSignal],
  )
  const tableColumns = useMemo(() => getVisibleColumns(query?.columns ?? [], options), [query?.columns, options])
  // Sized from every result, not just the filtered rows, so the columns hold still while the quick filter changes.
  const columnWidths = useMemo(() => tableColumns.map((column) => getColumnWidth(column, items)), [tableColumns, items])
  const tableMinWidth = columnWidths.reduce<number>((total, width) => total + (width ?? TITLE_COLUMN_MIN_WIDTH), 0)
  // Rows keep the query's order until a column header sorts them; the Inbox sorts within each group.
  const sortedItems = useMemo(() => {
    if (!sortField) return filteredItems
    const direction = sortDescending ? -1 : 1
    return filteredItems.map((item, index) => ({ item, index })).sort((left, right) => {
      let comparison = compareValues(queryColumnValue(left.item, sortField), queryColumnValue(right.item, sortField), sortField)
      // Age and Last change show the time since their date, so the shortest time, the latest date, sorts first.
      if (COLUMN_HEADINGS[sortField]) comparison = -comparison
      return comparison ? comparison * direction : left.index - right.index
    }).map(({ item }) => item)
  }, [filteredItems, sortField, sortDescending])
  const newItems = useMemo(() => sortedItems.filter((item) => newIds.has(item.id)), [sortedItems, newIds])
  const earlierItems = useMemo(() => sortedItems.filter((item) => !newIds.has(item.id)), [sortedItems, newIds])
  // The arrows follow the rows as listed: sorted, and in Inbox the New group, then the earlier group while it is shown.
  const previewIds = useMemo(
    () => (view === 'inbox' ? [...newItems, ...(showEarlier ? earlierItems : [])] : sortedItems).map((item) => item.id),
    [view, newItems, earlierItems, showEarlier, sortedItems],
  )
  // Scoped to the team and query, whose rows the previewed item belongs to.
  const selection = usePreviewSelection({
    ids: previewIds,
    getUrl: (id) => itemById.get(id)?.workItemUrl,
    scope: `${team?.id ?? ''}:${selectedId}`,
  })
  const [panelWidth, resizePanel] = usePreviewPanelWidth()
  const previewItem = selection.selectedId === null ? undefined : itemById.get(selection.selectedId)
  const previewLoad = useWorkItemPreview(previewSource, previewItem ? previewItem.id : null, selection.nextId)

  const persistPins = useCallback((next: string[]) => {
    if (!team) return
    try {
      savePinnedQueryIds(team.id, next)
      setPins(next)
      setStorageError(null)
    } catch (cause) {
      setStorageError(cause instanceof Error ? cause.message : 'Pinned queries could not be saved to browser storage.')
    }
  }, [team])

  const addQuery = useCallback(async (idOrLink: string) => {
    if (!props.queryEngine || !team) return
    setDialogError(null)
    try {
      const id = parseSavedQueryReference(idOrLink, team)
      const resolved = await props.queryEngine.getSavedQuery(team, id)
      if (resolved.queryType !== 'flat') {
        setDialogError('Only flat-list queries can be pinned. Tree and direct-link queries are not supported.')
        return
      }
      const next = pins.includes(id) ? pins : [...pins, id]
      savePinnedQueryIds(team.id, next)
      setPins(next)
      setSelectedId(id)
      setAddOpen(false)
      setReference('')
      setStorageError(null)
    } catch (cause) {
      setDialogError(cause instanceof Error ? cause.message : 'The query could not be resolved.')
    }
  }, [props.queryEngine, team, pins])

  const searchQueries = async () => {
    const search = searchText.trim()
    if (!props.queryEngine || !team || !search) return
    setSearching(true)
    setDialogError(null)
    try {
      const result = await props.queryEngine.searchSavedQueries(team, search)
      setSearchResults(result.queries)
      setSearchOutcome({ search, hasMore: result.hasMore })
    } catch (cause) {
      setSearchResults([])
      setSearchOutcome(null)
      setDialogError(cause instanceof Error ? cause.message : 'Azure DevOps queries could not be searched.')
    } finally {
      setSearching(false)
    }
  }

  const markSeen = () => {
    if (!team || !selectedId) return
    try {
      markSavedQuerySeen(orgName, projectName, selectedId, items.map((item) => item.id))
      setNewIds(new Set())
      setStorageError(null)
    } catch (cause) {
      setStorageError(cause instanceof Error ? cause.message : 'The current results could not be marked as seen.')
    }
  }

  const openOptions = () => {
    setDraftOptions(options)
    setOptionsError(null)
    setOptionsOpen(true)
  }

  const saveOptions = () => {
    if (!team || !selectedId) return
    try {
      saveSavedQueryOptions(orgName, projectName, selectedId, draftOptions)
      setOptions(draftOptions)
      setOptionsOpen(false)
      setOptionsError(null)
      setStorageError(null)
    } catch (cause) {
      setOptionsError(cause instanceof Error ? cause.message : 'Query options could not be saved.')
    }
  }

  const moveColumn = (referenceName: string, direction: -1 | 1) => {
    const visible = getVisibleColumns(query?.columns ?? [], draftOptions).map((column) => column.referenceName)
    const index = visible.indexOf(referenceName)
    const destination = index + direction
    if (index < 0 || destination < 0 || destination >= visible.length) return
    const next = [...visible]
    ;[next[index], next[destination]] = [next[destination], next[index]]
    setDraftOptions((current) => ({ ...current, columnOrder: next }))
  }

  const countMatches = (rows: SavedQueryWorkItem[]) => highlightedIds ? rows.filter((item) => highlightedIds.has(item.id)).length : 0
  const selectedQuery = query?.query ?? null
  const queryLabel = (id: string) => queryNames[id] ?? (id === selectedId ? selectedQuery?.name : undefined) ?? id
  const allColumnsForOptions = getVisibleColumns(query?.columns ?? [], DEFAULT_SAVED_QUERY_OPTIONS)
  const previewDisplayItem = previewItem && team ? {
    ...previewItem,
    workItemType: previewItem.workItemType ?? 'Work Item',
    workItemUrl: previewItem.workItemUrl ?? linkUrl(team.orgName, team.projectName, previewItem.id),
  } : undefined
  // Last change turns amber when the row is quiet; without that column, the Quiet signal goes under the title instead.
  const lastChangeShown = tableColumns.some((column) => column.referenceName === 'System.ChangedDate')
  // The sort survives hiding its column, so name it from all query columns.
  const sortedColumn = sortField ? query?.columns.find((column) => column.referenceName === sortField) : undefined
  const sortedColumnHeading = sortedColumn ? columnHeading(sortedColumn) : sortField
  const renderCell = (item: SavedQueryWorkItem, column: SavedQueryColumn) => {
    if (!team) return '—'
    const signals = itemSignals.get(item.id)
    if (column.referenceName === 'System.Title') {
      // Like the Backlog's Bug cell: Reload, Edit and the eye button follow the title, level with its first line.
      return (
        <Box sx={workItemTitleRowSx}>
          <Box sx={titleStackSx}>
            {renderQueryCell(item, column, team)}
            <QuerySignals
              item={item}
              isNew={view === 'table' && newIds.has(item.id)}
              waitingTags={signals?.waitingTags ?? []}
              quiet={!lastChangeShown && Boolean(signals?.quiet)}
              quietThresholdDays={options.quietThresholdDays}
            />
          </Box>
          <WorkItemActions item={item} />
          {previewSource ? (
            <PreviewToggleButton
              id={item.id}
              selected={selection.selectedId === item.id}
              panelId={QUERIES_PREVIEW_PANEL_ID}
              onToggle={selection.toggle}
            />
          ) : null}
        </Box>
      )
    }
    if (column.referenceName === 'System.ChangedDate') {
      return <LastChange changedAt={item.recentActivityAt} quiet={Boolean(signals?.quiet)} quietThresholdDays={options.quietThresholdDays} />
    }
    return renderQueryCell(item, column, team)
  }
  const renderRows = (rows: SavedQueryWorkItem[]) => rows.map((item) => (
    <TableRow
      key={item.id}
      hover
      selected={selection.selectedId === item.id}
      data-emphasis={highlightedIds ? highlightedIds.has(item.id) ? 'match' : 'dim' : undefined}
      data-preview-id={previewSource ? item.id : undefined}
      {...getEditableRowProps(editing, item)}
      onClick={previewSource ? (event) => {
        if (isPreviewRowClick(event)) selection.select(item.id)
      } : undefined}
    >
      {tableColumns.map((column, index) => (
        <TableCell
          key={`${column.referenceName}:${index}`}
          component={index === 0 ? 'th' : 'td'}
          scope={index === 0 ? 'row' : undefined}
          align={COLUMN_HEADINGS[column.referenceName] ? 'right' : undefined}
          sx={getCellSx(column.referenceName)}
        >
          {renderCell(item, column)}
        </TableCell>
      ))}
    </TableRow>
  ))

  const renderTable = () => (
    // Relative so the absolutely positioned visually hidden text is contained by this scroller, not the page.
    <Box role="region" aria-labelledby="queries-results-caption" tabIndex={0} sx={{ position: 'relative', flex: 1, minWidth: 0, minHeight: 0, overflow: 'auto', scrollbarGutter: 'stable' }}>
      <span id={SORT_DESCRIPTION_ID} hidden>change sort</span>
      <Table stickyHeader size="small" sx={tableSx} style={{ minWidth: tableMinWidth }}>
        <caption id="queries-results-caption" style={{ position: 'absolute', clipPath: 'inset(50%)', width: 1, height: 1, overflow: 'hidden', whiteSpace: 'nowrap' }}>
          {selectedQuery?.name ?? 'Saved query'} work items
        </caption>
        <colgroup>
          {tableColumns.map((column, index) => <col key={column.referenceName} style={{ width: columnWidths[index] }} />)}
        </colgroup>
        <TableHead>
          <TableRow>
            {tableColumns.map((column) => {
              const sorted = sortField === column.referenceName
              const heading = columnHeading(column)
              const tip = columnTip(column.referenceName, options.quietThresholdDays)
              return (
                <TableCell
                  key={column.referenceName}
                  align={COLUMN_HEADINGS[column.referenceName] ? 'right' : undefined}
                  sortDirection={sorted ? sortDescending ? 'desc' : 'asc' : false}
                  sx={stickyHeadCellSx}
                >
                  <TableSortLabel
                    active={sorted}
                    direction={sorted && sortDescending ? 'desc' : 'asc'}
                    aria-describedby={SORT_DESCRIPTION_ID}
                    sx={sortLabelSx}
                    onClick={() => {
                      if (sorted) setSortDescending((current) => !current)
                      else {
                        setSortField(column.referenceName)
                        setSortDescending(false)
                      }
                    }}
                  >
                    {tip ? <AppTooltip title={tip} describeChild><span>{heading}</span></AppTooltip> : heading}
                  </TableSortLabel>
                </TableCell>
              )
            })}
          </TableRow>
        </TableHead>
        {view === 'inbox' ? (
          <>
            <TableBody>
              <TableRow>
                <TableCell colSpan={tableColumns.length} sx={{ fontWeight: 700 }}>
                  <Box sx={groupHeadingSx}>
                    <span>
                      New to this query today · {newItems.length}
                      {highlightedIds ? <MatchCount count={countMatches(newItems)} /> : null}
                    </span>
                    {newIds.size ? (
                      <AppTooltip title="Count every current result as seen, so only later additions show as New" describeChild>
                        <Button size="small" onClick={markSeen}>Mark seen</Button>
                      </AppTooltip>
                    ) : null}
                  </Box>
                </TableCell>
              </TableRow>
              {renderRows(newItems)}
              {!newItems.length ? <TableRow><TableCell colSpan={tableColumns.length}>No new cases since your last daily visit.</TableCell></TableRow> : null}
            </TableBody>
            {earlierItems.length ? (
              <TableBody id="earlier-query-results">
                <TableRow>
                  <TableCell colSpan={tableColumns.length}>
                    <Button size="small" aria-expanded={showEarlier} aria-controls="earlier-query-results" onClick={() => setShowEarlier((current) => !current)}>
                      {showEarlier ? 'Hide' : 'Show'} earlier in this query · {earlierItems.length}
                    </Button>
                    {highlightedIds ? <Typography component="span" variant="body-sm"><MatchCount count={countMatches(earlierItems)} /></Typography> : null}
                  </TableCell>
                </TableRow>
                {showEarlier ? renderRows(earlierItems) : null}
              </TableBody>
            ) : null}
          </>
        ) : <TableBody>{renderRows(sortedItems)}</TableBody>}
      </Table>
    </Box>
  )

  const renderPreview = () => {
    if (selection.selectedId === null || !previewSource) return null
    const panel = {
      panelId: QUERIES_PREVIEW_PANEL_ID,
      panelRef: selection.panelRef,
      width: panelWidth,
      onResize: resizePanel,
      onClose: selection.close,
      id: selection.selectedId,
    }
    if (!previewItem || !previewDisplayItem) {
      return (
        <WorkItemPreviewPanel {...panel} missingTitle="No longer in this query">
          <Box component="p" sx={gonePromptSx}>
            Work item {panel.id} is no longer in this query.{previewIds.length ? ' Press the Down arrow for the next work item.' : ''}
          </Box>
        </WorkItemPreviewPanel>
      )
    }
    // Like the Backlog's panel, the header repeats the fields a row shows, editable the same way.
    const facts = (
      <>
        <span>
          <span className="label">State</span>
          <EditableFieldButton item={previewDisplayItem} field="state"><StateLabel state={previewItem.state} /></EditableFieldButton>
        </span>
        <span>
          <span className="label">Assigned</span>
          <EditableFieldButton item={previewDisplayItem} field="assignedTo">
            <PersonLabel person={previewItem.assignedTo} emptyLabel="Unassigned" />
          </EditableFieldButton>
        </span>
        <span><span className="label">Age</span><CreatedAge createdAt={previewItem.createdAt} /></span>
        <span>
          <span className="label">Last change</span>
          <LastChange
            changedAt={previewItem.recentActivityAt}
            quiet={Boolean(itemSignals.get(previewItem.id)?.quiet)}
            quietThresholdDays={options.quietThresholdDays}
          />
        </span>
      </>
    )
    return (
      <WorkItemPreviewPanel {...panel} item={previewDisplayItem} editItem={previewDisplayItem} facts={facts}>
        <WorkItemPreviewDetails item={previewDisplayItem} editItem={previewDisplayItem} load={previewLoad} images={previewSource.images} />
      </WorkItemPreviewPanel>
    )
  }

  return (
    <>
      <PageToolbar iconHref={svgFind} title="Queries" isPageTitle wrap>
        {pins.length ? (
          <FormControl size="small" sx={{ minWidth: 120, flex: '0 1 220px' }}>
            <Select
              aria-label="Query"
              value={selectedId}
              renderValue={(id) => queryLabel(String(id))}
              onChange={(event) => {
                const id = readStringSelectValue(event.target.value)
                if (id === ADD_QUERY_VALUE) setAddOpen(true)
                else setSelectedId(id)
              }}
            >
              {[
                ...pins.map((id) => <MenuItem key={id} value={id}>{queryLabel(id)}</MenuItem>),
                <SelectMenuSeparator key="add-query-separator" />,
                <MenuItem key={ADD_QUERY_VALUE} value={ADD_QUERY_VALUE} disabled={!canLoad}>
                  <Icon href={svgAdd} />
                  Add query…
                </MenuItem>,
              ]}
            </Select>
          </FormControl>
        ) : null}
        <Typography variant="body-sm" color="text.secondary" aria-live="polite">
          {loading ? 'Loading…' : selectedQuery ? `${items.length} work items` : ''}
        </Typography>
        <QuickFilterField
          label="Quick filter query work items"
          value={filter}
          onChange={setFilter}
          onClear={() => setFilter('')}
          inputRef={props.quickFilterInputRef}
          disabled={!canLoad || !items.length}
        />
        {pins.length ? (
          <AppTooltip title="Open this query in Azure DevOps, to edit it or make bulk changes" describeChild>
            <span>
              {selectedId ? (
                <Button
                  size="small" variant="contained" color="primary" href={queryUrl(orgName, projectName, selectedId)}
                  target="_blank" rel="noopener noreferrer" startIcon={<Icon href={svgWindowPopout} alt="" />} sx={openQuerySx}
                >
                  Open in ADO
                  <Box component="span" sx={visuallyHiddenSx}> (opens in a new tab)</Box>
                </Button>
              ) : (
                <Button size="small" variant="contained" color="primary" disabled startIcon={<Icon href={svgWindowPopout} alt="" />} sx={openQuerySx}>
                  Open in ADO
                </Button>
              )}
            </span>
          </AppTooltip>
        ) : null}
        <TeamToolbarControls
          teamOptions={props.teamOptions}
          selectedTeamId={props.selectedTeamId}
          onTeamChange={props.onTeamChange}
          teamManagementUrl={props.teamManagementUrl}
          beforeChildren={pins.length ? (
            <>
              <Typography variant="body-sm" sx={{ fontWeight: 700, whiteSpace: 'nowrap', '@container (max-width: 960px)': { display: 'none' } }}>
                View
              </Typography>
              <ToggleButtonGroup
                size="small"
                exclusive
                value={view}
                aria-label="Query view"
                onChange={(_event, value: QueryView | null) => { if (value) setView(value) }}
              >
                <ToggleButton value="table" render={<Button size="small" startIcon={<Icon href={svgTable} />} />}>Table</ToggleButton>
                <ToggleButton value="inbox" render={<Button size="small" startIcon={<Icon href={svgInbox} />} />}>Inbox</ToggleButton>
              </ToggleButtonGroup>
            </>
          ) : undefined}
        >
          <AppTooltip title="Query options">
            <span><IconButton aria-label="Query options" onClick={openOptions} disabled={!selectedQuery}>
              <Icon href={svgSettings} />
            </IconButton></span>
          </AppTooltip>
          <SyncStatus syncedAt={canLoad ? syncedAt : null} isLoading={canLoad && loading} />
          <AppTooltip title="Refresh">
            <span><IconButton aria-label="Refresh" onClick={refreshQuery} disabled={!canLoad || !selectedId || loading} aria-busy={loading || undefined}>
              {loading ? <CircularProgress size={16} aria-hidden="true" /> : <Icon href={svgCloudSync} />}
            </IconButton></span>
          </AppTooltip>
        </TeamToolbarControls>
      </PageToolbar>

      {storageError ? <Alert severity="warning" role="alert">{storageError}</Alert> : null}
      {queryNamesError ? <Alert severity="warning" role="alert">Pinned query names could not be loaded. Query IDs are shown instead. {queryNamesError}</Alert> : null}
      {linkError ? (
        <Alert
          severity="warning"
          role="alert"
          action={<Button size="small" onClick={() => setLinksNonce((current) => current + 1)}>Retry</Button>}
        >
          Linked work could not be loaded, so No linked work is not counted. {linkError}
        </Alert>
      ) : null}
      {error ? <Alert severity="error" role="alert" action={<Button size="small" onClick={refreshQuery}>Retry</Button>}>{error}</Alert> : null}
      {!props.teamOptions.length ? (
        <Typography sx={{ p: 2 }}>Configure a team to select its Azure DevOps project.</Typography>
      ) : !props.patConfigured ? (
        <Typography sx={{ p: 2 }}>Configure an Azure DevOps PAT to load saved queries.</Typography>
      ) : !pins.length ? (
        <Box sx={{ p: 3 }}>
          <Typography variant="body-lg" render={<h2 />}>No pinned queries</Typography>
          <Typography color="text.secondary" sx={{ mb: 2 }}>Pin an existing flat-list query from Azure DevOps to review its results here.</Typography>
          <Button variant="contained" onClick={() => setAddOpen(true)}>Add a query</Button>
        </Box>
      ) : loading ? (
        <Box role="status" sx={{ flex: 1, display: 'grid', placeItems: 'center' }}><CircularProgress /></Box>
      ) : error ? null : (
        <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
          {items.length ? (
            <AttentionBar
              label="Signals"
              facets={signalFacets}
              facetCounts={signalCounts}
              totalItems={filteredItems.length}
              activeFacet={activeFacet}
              highlightedCount={highlightedIds?.size ?? 0}
              onChange={setActiveSignal}
              itemNoun={ITEM_NOUN}
            />
          ) : null}
          {/* The panel sits beside the results, like the Backlog's, while the Signals bar spans both. */}
          <Box data-preview-layout sx={previewLayoutSx}>
            {filteredItems.length ? renderTable() : (
              <Box role="status" sx={{ flex: 1, minWidth: 0, p: 3 }}>
                <Typography color="text.secondary">
                  {items.length ? 'No query results match the filter.' : 'This query returned no work items.'}
                </Typography>
              </Box>
            )}
            {renderPreview()}
          </Box>
        </Box>
      )}

      <Box role="status" sx={visuallyHiddenSx} aria-live="polite">
        {sortField ? `Sorted by ${sortedColumnHeading}, ${sortDescending ? 'descending' : 'ascending'}, ${sortedItems.length} rows.` : ''}
      </Box>

      <Dialog open={addOpen} onClose={() => setAddOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>Add an Azure DevOps query</DialogTitle>
        <DialogContent>
          <Typography variant="body-sm" color="text.secondary" sx={{ mb: 1 }}>
            Paste a query URL or ID, or search the selected project&apos;s saved queries.
          </Typography>
          <Box
            component="form"
            onSubmit={(event) => {
              event.preventDefault()
              void addQuery(reference)
            }}
            sx={{ display: 'flex', alignItems: 'flex-end', gap: 1 }}
          >
            <TextField
              autoFocus
              fullWidth
              label="Query link or ID"
              name="queryReference"
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
            <Button type="submit" variant="contained" disabled={!reference.trim()}>Pin</Button>
          </Box>
          <Box
            component="form"
            onSubmit={(event) => {
              event.preventDefault()
              void searchQueries()
            }}
            sx={{ display: 'flex', alignItems: 'flex-end', gap: 1, mt: 2 }}
          >
            <TextField
              fullWidth
              label="Search query names"
              name="querySearch"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
            />
            <Button type="submit" disabled={searching || !searchText.trim()}>
              {searching ? <CircularProgress size={16} /> : 'Search'}
            </Button>
          </Box>
          {dialogError ? <Alert severity="error" role="alert" sx={{ mt: 1.5 }}>{dialogError}</Alert> : null}
          <Typography role="status" variant="body-sm" color="text.secondary" sx={{ mt: searchOutcome ? 1.5 : 0 }}>
            {!searchOutcome ? '' : !searchResults.length
              ? `No saved queries match “${searchOutcome.search}”.`
              : searchOutcome.hasMore
                ? `Showing the first ${searchResults.length} matches for “${searchOutcome.search}”. Refine the search to narrow them.`
                : `${searchResults.length} ${searchResults.length === 1 ? 'query matches' : 'queries match'} “${searchOutcome.search}”.`}
          </Typography>
          <Stack spacing={0.5} sx={{ mt: 1.5, maxHeight: 300, overflow: 'auto' }}>
            {searchResults.map((entry) => (
              <Box key={entry.id} sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1, p: 1, borderBottom: 1, borderColor: 'divider' }}>
                <Box sx={{ minWidth: 0 }}>
                  <Typography>{entry.name}</Typography>
                  <Typography variant="body-sm" color="text.secondary">{entry.path || 'Shared Queries'}</Typography>
                </Box>
                <Button size="small" onClick={() => void addQuery(entry.id)} disabled={pins.includes(entry.id) || entry.queryType !== 'flat'}>
                  {pins.includes(entry.id) ? 'Pinned' : entry.queryType === 'flat' ? 'Pin' : 'Unsupported'}
                </Button>
              </Box>
            ))}
          </Stack>
        </DialogContent>
        <DialogActions><Button onClick={() => setAddOpen(false)}>Close</Button></DialogActions>
      </Dialog>

      <Dialog open={optionsOpen} onClose={() => setOptionsOpen(false)} fullWidth maxWidth="md">
        <DialogTitle>Query options · {selectedQuery?.name}</DialogTitle>
        <DialogContent>
          {selectedQuery ? (
            <Stack spacing={2}>
              <Box>
                <Typography variant="body-md" sx={{ fontWeight: 700 }}>Source</Typography>
                <Typography variant="body-sm" color="text.secondary">
                  {selectedQuery.path || 'Shared Queries'} · {selectedQuery.isMine ? 'Only you can open this query' : 'Shared with the project'} · Flat-list query
                </Typography>
                <Typography variant="body-sm" color="text.secondary">
                  The query definition stays in Azure DevOps. Edit it there, then refresh this page to load its latest columns and results.
                </Typography>
                <Button
                  size="small"
                  href={queryUrl(orgName, projectName, selectedQuery.id)}
                  target="_blank"
                  rel="noopener noreferrer"
                  startIcon={<Icon href={svgWindowPopout} />}
                  sx={{ mt: 0.5 }}
                >
                  Open or edit in ADO
                </Button>
              </Box>

              <Box>
                <Typography variant="body-md" sx={{ fontWeight: 700 }}>Columns</Typography>
                <Typography variant="body-sm" color="text.secondary">
                  Query columns keep their ADO order. Created Date shows as Age and Changed Date as Last change, the time since each. Tags show beside each title in the Work item column, so the Tags column is left out.
                </Typography>
                <Stack spacing={0.25} sx={{ mt: 0.5 }}>
                  {allColumnsForOptions.map((column) => {
                    const visibleOrder = getVisibleColumns(query?.columns ?? [], draftOptions)
                    const index = visibleOrder.findIndex((entry) => entry.referenceName === column.referenceName)
                    const alwaysVisible = column.referenceName === 'System.Title'
                    const heading = columnHeading(column)
                    return (
                      <Box key={column.referenceName} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        <FormControlLabel
                          sx={{ flex: 1 }}
                          control={(
                            <Checkbox
                              checked={alwaysVisible || !draftOptions.hiddenColumns.includes(column.referenceName)}
                              disabled={alwaysVisible}
                              onChange={(event) => setDraftOptions((current) => ({
                                ...current,
                                hiddenColumns: event.target.checked
                                  ? current.hiddenColumns.filter((field) => field !== column.referenceName)
                                  : [...new Set([...current.hiddenColumns, column.referenceName])],
                              }))}
                            />
                          )}
                          label={heading === column.name ? heading : `${heading} (${column.name})`}
                        />
                        <IconButton
                          aria-label={`Move ${heading} up`}
                          disabled={index <= 0}
                          onClick={() => moveColumn(column.referenceName, -1)}
                        >
                          <Icon href={svgArrowUp} />
                        </IconButton>
                        <IconButton
                          aria-label={`Move ${heading} down`}
                          disabled={index < 0 || index >= visibleOrder.length - 1}
                          onClick={() => moveColumn(column.referenceName, 1)}
                        >
                          <Icon href={svgArrowDown} />
                        </IconButton>
                      </Box>
                    )
                  })}
                </Stack>
              </Box>

              <Box>
                <Typography variant="body-md" sx={{ fontWeight: 700 }}>Signals</Typography>
                <TextField
                  fullWidth
                  size="small"
                  label="Waiting tags"
                  helperText="Separate tags with commas. Matching cases show a Waiting signal under the title and are never flagged as quiet."
                  value={draftOptions.waitingTags.join(', ')}
                  onChange={(event) => setDraftOptions((current) => ({
                    ...current,
                    waitingTags: [...new Set(event.target.value.split(',').map((tag) => tag.trim()).filter(Boolean))],
                  }))}
                  sx={{ mt: 0.75 }}
                />
                <TextField
                  size="small"
                  type="number"
                  label="Quiet threshold (days)"
                  helperText="Last change turns amber after this many days without a change."
                  value={draftOptions.quietThresholdDays}
                  slotProps={{ htmlInput: { min: 1, max: 365, step: 1 } }}
                  onChange={(event) => {
                    const value = Number(event.target.value)
                    if (Number.isSafeInteger(value) && value >= 1 && value <= 365) {
                      setDraftOptions((current) => ({ ...current, quietThresholdDays: value }))
                    }
                  }}
                  sx={{ mt: 1 }}
                />
              </Box>

              <Box>
                <Typography variant="body-md" sx={{ fontWeight: 700 }}>Daily new marker</Typography>
                <Typography variant="body-sm" color="text.secondary">
                  New means the item was not in this query on your last visit from an earlier day. The baseline is saved in this browser.
                </Typography>
                <Button size="small" onClick={markSeen} sx={{ mt: 0.5 }}>Mark everything as seen</Button>
              </Box>
              {optionsError ? <Alert severity="error" role="alert">{optionsError}</Alert> : null}
            </Stack>
          ) : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => {
            persistPins(pins.filter((id) => id !== selectedId))
            setOptionsOpen(false)
          }}>Unpin this query</Button>
          <Button onClick={() => setOptionsOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={saveOptions}>Save options</Button>
        </DialogActions>
      </Dialog>
    </>
  )
}

function linkUrl(orgName: string, projectName: string, id: number): string {
  return `https://dev.azure.com/${encodeURIComponent(orgName)}/${encodeURIComponent(projectName)}/_workitems/edit/${id}`
}

function queryUrl(orgName: string, projectName: string, id: string): string {
  return `https://dev.azure.com/${encodeURIComponent(orgName)}/${encodeURIComponent(projectName)}/_queries/query/${encodeURIComponent(id)}`
}
