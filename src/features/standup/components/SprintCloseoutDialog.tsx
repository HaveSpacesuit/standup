import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  Link,
  ListItemText,
  Menu,
  MenuItem,
  Select,
  Skeleton,
  Snackbar,
  Typography,
} from '@mui/material'
import { useTheme, type SxProps, type Theme } from '@mui/material/styles'
import { Icon } from '@stratakit/mui'
import svgArrowLeft from '@stratakit/icons/arrow-left.svg'
import svgArrowRight from '@stratakit/icons/arrow-right.svg'
import svgChevronDown from '@stratakit/icons/chevron-down.svg'
import svgChevronRight from '@stratakit/icons/chevron-right.svg'
import svgClock from '@stratakit/icons/clock.svg'
import svgDismiss from '@stratakit/icons/dismiss.svg'
import svgFilter from '@stratakit/icons/filter.svg'
import svgGitBranch from '@stratakit/icons/git-branch.svg'
import svgHistory from '@stratakit/icons/history.svg'
import svgInfo from '@stratakit/icons/info.svg'
import svgLink from '@stratakit/icons/link.svg'
import svgMinus from '@stratakit/icons/minus.svg'
import svgPlay from '@stratakit/icons/play.svg'
import svgRefresh from '@stratakit/icons/refresh.svg'
import svgReschedule from '@stratakit/icons/reschedule.svg'
import svgStatusError from '@stratakit/icons/status-error.svg'
import svgStatusSuccess from '@stratakit/icons/status-success.svg'
import svgStatusWarning from '@stratakit/icons/status-warning.svg'
import svgStop from '@stratakit/icons/stop.svg'
import svgTag from '@stratakit/icons/tag.svg'
import svgUndo from '@stratakit/icons/undo.svg'
import svgUser from '@stratakit/icons/user.svg'
import type { IdentityRef } from '../../../ado/identity'
import type { WorkItemSummary } from '../../../ado/queryEngine'
import type { WorkItemStatus } from '../../../ado/workItemStatus'
import {
  formatClock,
  getCloseoutGroupIds,
  type SprintCloseoutController,
  type SprintCloseoutDialog as CloseoutDialogState,
  type SprintCloseoutNotice,
} from '../hooks/useSprintCloseout'
import { parseDateOnly } from '../utils/dateOnly'
import {
  countCloseoutRows,
  describeCloseoutMoves,
  describeCloseoutRun,
  describeCloseoutTiming,
  describeDestinations,
  followsParent,
  formatWeekdayDate,
  getCarryDestination,
  getCloseoutMoves,
  getCloseoutTiming,
  getCurrentIteration,
  getMovableRows,
  getNextIteration,
  getStartedOn,
  getStayingUnfinished,
  plural,
  sumEffort,
  type CloseoutDestination,
  type CloseoutGroup,
  type CloseoutNote,
  type CloseoutNoteIcon,
  type CloseoutNoteTone,
  type CloseoutRecord,
  type CloseoutRow,
  type CloseoutRunRow,
  type CloseoutRunStatus,
  type CloseoutUndoRow,
  type SprintCloseoutPlan,
} from '../utils/sprintCloseout'
import { formatSprintDate, formatSprintDateRange } from '../utils/sprintDates'
import { getStatusColumnColor } from '../utils/statusColumnStyles'
import { AdoAvatar } from './AdoAvatar'
import { visuallyHiddenSx } from './developmentCardDisplay'
import { WorkItemTypeIcon } from './WorkItemCardParts'
import { METER_TRACK_COLOR } from './workItemTableDisplay'

type Controller = SprintCloseoutController
type TypeIconSource = Pick<WorkItemSummary, 'workItemIconUrl' | 'workItemType'>
type GroupKey = CloseoutGroup | 'moved'

const BORDER = '1px solid var(--stratakit-color-border-neutral-muted)'
const ATTENTION_TEXT = 'var(--stratakit-color-text-attention-base)'
const ACCENT_TEXT = 'var(--stratakit-color-text-accent-strong)'
const POSITIVE_TEXT = 'var(--stratakit-color-text-positive-base)'

const DEFAULT_OPEN_GROUPS: Record<GroupKey, boolean> = {
  carry: true,
  hidden: true,
  backport: true,
  staysDone: false,
  leftAlone: false,
  moved: false,
}

const NOTE_ICONS: Record<CloseoutNoteIcon, string> = {
  hidden: svgFilter,
  parent: svgLink,
  history: svgHistory,
  'pull-request': svgGitBranch,
  unassigned: svgUser,
  blocked: svgStatusError,
  done: svgStatusSuccess,
  late: svgClock,
  tag: svgTag,
}

const NOTE_COLORS: Record<CloseoutNoteTone, string> = {
  neutral: 'text.secondary',
  info: 'var(--stratakit-color-text-info-base)',
  attention: ATTENTION_TEXT,
  critical: 'var(--stratakit-color-text-critical-base)',
  positive: POSITIVE_TEXT,
}

const RUN_STATUS: Record<CloseoutRunStatus, { icon: string; label: string; color: string }> = {
  pending: { icon: svgClock, label: 'Waiting', color: 'text.secondary' },
  moving: { icon: svgRefresh, label: 'Moving…', color: ACCENT_TEXT },
  moved: { icon: svgStatusSuccess, label: 'Moved', color: POSITIVE_TEXT },
  skipped: { icon: svgStatusWarning, label: 'Skipped', color: ATTENTION_TEXT },
  failed: { icon: svgStatusError, label: 'Failed', color: 'var(--stratakit-color-text-critical-base)' },
  notstarted: { icon: svgMinus, label: 'Not started', color: 'text.secondary' },
}

const RUN_SEGMENTS = [
  { status: 'moved', label: 'Moved', color: 'var(--stratakit-color-icon-positive-base)' },
  { status: 'skipped', label: 'Skipped', color: 'var(--stratakit-color-icon-attention-base)' },
  { status: 'failed', label: 'Failed', color: 'var(--stratakit-color-icon-critical-base)' },
] as const

const REVIEW_COLUMNS = ['Select', 'Item', 'Title', 'Assigned to', 'State', 'Effort', 'Destination'] as const
const REVIEW_WIDTHS = [44, 92, undefined, 150, 140, 44, 184] as const
const RUN_COLUMNS = ['Item', 'Title', 'Move', 'Status'] as const
const RUN_WIDTHS = [96, undefined, 230, 120] as const

const tableSx: SxProps<Theme> = {
  width: '100%',
  borderCollapse: 'collapse',
  tableLayout: 'fixed',
  fontSize: 13,
  '& td': { px: 2, py: 1.5, borderTop: BORDER, verticalAlign: 'middle', overflowWrap: 'anywhere' },
  '& td[data-check]': { px: 0.5, textAlign: 'center' },
  '& tr[data-off] td:not([data-check]):not([data-destination])': { opacity: 0.55 },
  '& tr[data-now] td': { bgcolor: 'var(--stratakit-color-bg-accent-muted)' },
}

const ellipsisSx: SxProps<Theme> = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

function samePath(left?: string | null, right?: string | null): boolean {
  return (left ?? '').trim().toLowerCase() === (right ?? '').trim().toLowerCase()
}

function sprintRange(sprint: { startDate?: string; finishDate?: string }): string {
  return formatSprintDateRange(sprint.startDate, sprint.finishDate, { short: true })
}

function describeDestinationDate(destination: CloseoutDestination): string {
  if (destination.isBacklog) return 'no sprint'
  const start = parseDateOnly(destination.startDate)
  if (!start) return ''
  return `${getStartedOn(destination) ? 'started' : 'starts'} ${formatSprintDate(start)}`
}

/** "at 4:12 PM" today, else "on Nov 14 at 4:12 PM". */
function formatWhen(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const today = new Date()
  const sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()
  return sameDay ? `at ${formatClock(date)}` : `on ${formatSprintDate(date)} at ${formatClock(date)}`
}

/**
 * Reviews a sprint close-out before anything changes, then shows each item move and what to check afterwards. Every
 * step names what will move where; nothing changes until the primary button in the review is pressed.
 */
export function SprintCloseoutDialog({ controller, teamName, onApply }: {
  controller: Controller
  teamName: string
  /** Starts the reviewed close-out; the page also brings the Sprint view forward behind the dialog. */
  onApply: () => void
}) {
  const headingId = useId()
  const [openGroups, setOpenGroups] = useState(DEFAULT_OPEN_GROUPS)
  const { dialog } = controller
  const typeIcons = useMemo(() => {
    const icons = new Map<number, TypeIconSource>()
    if (dialog?.plan) {
      for (const row of [...getMovableRows(dialog.plan), ...dialog.plan.staysDone, ...dialog.plan.leftAlone]) icons.set(row.item.id, row.item)
    }
    for (const row of dialog?.undoRows ?? []) if (row.item) icons.set(row.item.id, row.item)
    return icons
  }, [dialog?.plan, dialog?.undoRows])
  if (!dialog) return null

  const toggleGroup = (group: GroupKey) => setOpenGroups((current) => ({ ...current, [group]: !current[group] }))
  const props = { controller, dialog, headingId, teamName }
  let content: ReactNode
  if (dialog.run && dialog.step === 'running') content = <RunningStep {...props} typeIcons={typeIcons} />
  else if (dialog.run && dialog.step === 'result') content = <ResultStep {...props} typeIcons={typeIcons} openGroups={openGroups} onToggleGroup={toggleGroup} />
  else if (dialog.mode === 'undo') content = <UndoStep {...props} />
  else if (dialog.step === 'loading') content = <LoadingStep {...props} />
  else content = <ReviewStep {...props} openGroups={openGroups} onToggleGroup={toggleGroup} onApply={onApply} />

  return (
    <Dialog
      open
      // While items move, Escape and clicks outside only explain how to stop.
      onClose={controller.close}
      fullWidth
      maxWidth="lg"
      scroll="paper"
      aria-labelledby={headingId}
      slotProps={{ paper: { sx: { height: 'min(880px, calc(100% - 64px))' } } }}
    >
      {content}
    </Dialog>
  )
}

type StepProps = {
  controller: Controller
  dialog: CloseoutDialogState
  headingId: string
  teamName: string
}

// ─── Shell ───────────────────────────────────────────────────────────────────

type HeaderTone = 'neutral' | 'positive' | 'attention'

const HEADER_TONES: Record<HeaderTone, { bg: string; color: string }> = {
  neutral: { bg: 'var(--stratakit-color-bg-accent-muted)', color: 'var(--stratakit-color-icon-accent-strong)' },
  positive: { bg: 'var(--stratakit-color-bg-positive-muted)', color: 'var(--stratakit-color-icon-positive-base)' },
  attention: { bg: 'var(--stratakit-color-bg-attention-muted)', color: 'var(--stratakit-color-icon-attention-base)' },
}

function DialogHeader({ headingId, icon, tone = 'neutral', heading, subtitle, onClose }: {
  headingId: string
  icon: string
  tone?: HeaderTone
  heading: string
  subtitle: ReactNode
  onClose?: () => void
}) {
  const headingRef = useRef<HTMLHeadingElement>(null)
  // Each step replaces the dialog's content, so its heading takes focus as the dialog's did when it opened.
  useEffect(() => {
    headingRef.current?.focus({ preventScroll: true })
  }, [])
  const colors = HEADER_TONES[tone]
  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 3, px: 6, pt: 5, pb: 4 }}>
      <Box
        aria-hidden
        sx={{ display: 'grid', placeItems: 'center', width: 36, height: 36, flex: '0 0 auto', borderRadius: 1, bgcolor: colors.bg, color: colors.color }}
      >
        <Icon href={icon} size="regular" />
      </Box>
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <DialogTitle
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          render={<h2 />}
          // Only script focuses the heading. StrataKit forces focus rings with an unlayered !important rule, which a layered !important beats.
          sx={{ p: 0, overflowWrap: 'anywhere', '&:focus-visible': { outline: 'none !important' } }}
        >
          {heading}
        </DialogTitle>
        <Typography variant="body-sm" color="text.secondary" sx={{ mt: 0.5 }}>{subtitle}</Typography>
      </Box>
      {onClose ? (
        <IconButton nativeButton label="Close" onClick={onClose}>
          <Icon href={svgDismiss} />
        </IconButton>
      ) : null}
    </Box>
  )
}

function DialogBody({ busy, children }: { busy?: boolean; children: ReactNode }) {
  return (
    <DialogContent
      dividers
      aria-busy={busy || undefined}
      // Keep visually hidden row labels in this scroll container rather than the outer dialog.
      sx={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 4, px: 6, py: 4, overscrollBehavior: 'contain' }}
    >
      {children}
    </DialogContent>
  )
}

function DialogFooter({ summary, children }: { summary?: ReactNode; children: ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 3, px: 6, py: 4 }}>
      <Box role="status" sx={{ flex: '1 1 360px', minWidth: 0 }}>{summary}</Box>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 2 }}>{children}</Box>
    </Box>
  )
}

function WarnLine({ children }: { children: ReactNode }) {
  return (
    <Typography variant="body-sm" sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1, color: ATTENTION_TEXT, fontWeight: 600 }}>
      <Icon href={svgStatusWarning} />
      {children}
    </Typography>
  )
}

function NoWriteAccessAlert() {
  return (
    <Alert severity="error" role="alert">
      <strong>Your token can read work items but can&apos;t change them.</strong> Add the <strong>Work Items (Read &amp; write)</strong> scope
      to your personal access token in Settings, then re-check. You can still look through what would move.
    </Alert>
  )
}

function LoadingRows({ message, detail }: { message: string; detail?: string }) {
  return (
    <>
      <Box>
        <Typography role="status" variant="body-md" sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <Icon href={svgRefresh} />
          {message}
        </Typography>
        {detail ? <Typography variant="body-sm" color="text.secondary" sx={{ mt: 1 }}>{detail}</Typography> : null}
      </Box>
      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {[92, 74, 86, 61, 88, 70, 80].map((width) => <Skeleton key={width} variant="rounded" height={28} width={`${width}%`} />)}
      </Box>
    </>
  )
}

// ─── Pieces ──────────────────────────────────────────────────────────────────

function Tile({ count, label, color, sub }: { count: number; label: ReactNode; color: string; sub: ReactNode }) {
  return (
    <Box sx={{ flex: '1 1 160px', minWidth: 0, px: 3, py: 2.5, borderRadius: 1, border: BORDER, borderLeft: `3px solid ${color}`, opacity: count ? 1 : 0.7 }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5 }}>
        <Typography component="span" sx={{ fontSize: 22, fontWeight: 600, lineHeight: 1.15, fontVariantNumeric: 'tabular-nums' }}>{count}</Typography>
        <Typography component="span" variant="body-sm" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5, fontWeight: 600 }}>{label}</Typography>
      </Box>
      <Typography variant="body-sm" color="text.secondary" sx={{ mt: 0.5 }}>{sub}</Typography>
    </Box>
  )
}

function Tiles({ children }: { children: ReactNode }) {
  return <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>{children}</Box>
}

function CountPill({ count }: { count: number }) {
  return (
    <Box component="span" sx={{ px: 1.75, borderRadius: 999, bgcolor: METER_TRACK_COLOR, fontSize: 11, fontWeight: 600, lineHeight: '18px', fontVariantNumeric: 'tabular-nums' }}>
      {count}
    </Box>
  )
}

function EmptyNote({ children }: { children: ReactNode }) {
  return (
    <Box sx={{ px: 3, py: 2.5, border: BORDER, borderRadius: 1 }}>
      <Typography variant="body-sm" color="text.secondary">{children}</Typography>
    </Box>
  )
}

function GroupSection({ heading, count, why, icon, open, onToggle, selectAll, footer, children }: {
  heading: string
  count: number
  why?: ReactNode
  icon?: string
  /** Collapsible when set. */
  open?: boolean
  onToggle?: () => void
  selectAll?: { total: number; checked: number; onChange: (checked: boolean) => void; disabled?: boolean }
  footer?: ReactNode
  children: ReactNode
}) {
  const collapsible = open !== undefined
  return (
    <Box component="section" aria-label={heading} sx={{ flex: '0 0 auto', border: BORDER, borderRadius: 1, overflow: 'hidden' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 2, rowGap: 0.5, px: 2, py: 1.25, bgcolor: 'var(--stratakit-color-bg-page-base)' }}>
        {collapsible ? (
          <IconButton nativeButton size="small" label={`${open ? 'Collapse' : 'Expand'} ${heading}`} aria-expanded={open} onClick={onToggle}>
            <Icon href={open ? svgChevronDown : svgChevronRight} />
          </IconButton>
        ) : icon ? <Box component="span" sx={{ display: 'inline-flex', px: 1 }}><Icon href={icon} /></Box> : null}
        {selectAll ? (
          <Checkbox
            checked={selectAll.total > 0 && selectAll.checked === selectAll.total}
            indeterminate={selectAll.checked > 0 && selectAll.checked < selectAll.total}
            disabled={selectAll.disabled || selectAll.total === 0}
            onChange={(_event, checked) => selectAll.onChange(checked)}
            slotProps={{ input: { 'aria-label': `Select all: ${heading}` } }}
          />
        ) : null}
        <Typography component="h3" variant="body-md" sx={{ fontWeight: 600 }}>{heading}</Typography>
        <CountPill count={count} />
        <Typography variant="body-sm" color="text.secondary" sx={{ flex: '1 1 240px', minWidth: 0 }}>{why}</Typography>
        {selectAll ? (
          <Typography variant="body-sm" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
            {selectAll.checked} of {selectAll.total} selected
          </Typography>
        ) : null}
      </Box>
      {!collapsible || open ? (
        <>
          {children}
          {footer ? (
            <Typography variant="body-sm" color="text.secondary" sx={{ px: 3, py: 1.5, borderTop: BORDER }}>{footer}</Typography>
          ) : null}
        </>
      ) : null}
    </Box>
  )
}

function Table({ label, columns, widths, children }: {
  label: string
  columns: readonly string[]
  widths: readonly (number | undefined)[]
  children: ReactNode
}) {
  return (
    <Box component="table" aria-label={label} sx={tableSx}>
      <colgroup>
        {widths.map((width, index) => <col key={columns[index]} style={width ? { width } : undefined} />)}
      </colgroup>
      <thead>
        <tr>
          {columns.map((column) => (
            <Box component="th" key={column} scope="col" sx={{ p: 0, height: 0, border: 0 }}>
              <Box component="span" sx={visuallyHiddenSx}>{column}</Box>
            </Box>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </Box>
  )
}

function ItemId({ id, item, href }: { id: number; item?: TypeIconSource; href: string }) {
  return (
    <Link href={href} target="_blank" rel="noopener noreferrer" underline="hover" color="inherit" sx={{ display: 'inline-flex', alignItems: 'center', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
      {item ? <WorkItemTypeIcon item={item} /> : null}
      {id}
    </Link>
  )
}

function Notes({ notes }: { notes: readonly CloseoutNote[] }) {
  if (!notes.length) return null
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 2.5, rowGap: 0.25, mt: 0.5 }}>
      {notes.map((note) => (
        <Typography key={`${note.icon}:${note.text}`} component="span" variant="body-sm" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, color: NOTE_COLORS[note.tone] }}>
          <Icon href={NOTE_ICONS[note.icon]} />
          {note.text}
        </Typography>
      ))}
    </Box>
  )
}

function Assignee({ identity }: { identity?: IdentityRef }) {
  if (!identity) return <Typography component="span" variant="body-sm" color="text.secondary">Unassigned</Typography>
  const name = identity.displayName ?? identity.uniqueName ?? 'Unknown'
  return (
    <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
      <AdoAvatar alt="" src={identity.imageUrl} sx={{ width: 16, height: 16, fontSize: 9, flex: '0 0 auto' }}>
        {name.trim().charAt(0).toUpperCase()}
      </AdoAvatar>
      <Box component="span" sx={ellipsisSx}>{name}</Box>
    </Box>
  )
}

function ItemState({ state, status }: { state?: string; status?: WorkItemStatus }) {
  const theme = useTheme()
  return (
    <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
      <Box
        component="span"
        aria-hidden
        sx={{ width: 8, height: 8, flex: '0 0 auto', borderRadius: 999, bgcolor: status ? getStatusColumnColor(status, theme.palette) : METER_TRACK_COLOR }}
      />
      <Box component="span" sx={ellipsisSx}>{state ?? '–'}</Box>
    </Box>
  )
}

function MoveLabel({ from, to }: { from: string; to: string }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 0.75 }}>
      {from}
      <Icon href={svgArrowRight} />
      <Box component="span" sx={visuallyHiddenSx}> to </Box>
      <strong>{to}</strong>
    </Box>
  )
}

function Quiet({ children }: { children: ReactNode }) {
  return <Typography component="span" variant="body-sm" color="text.secondary">{children}</Typography>
}

function RunStatus({ status }: { status: CloseoutRunStatus }) {
  const { icon, label, color } = RUN_STATUS[status]
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1, color, fontWeight: status === 'moving' ? 600 : undefined }}>
      <Icon href={icon} />
      {label}
    </Box>
  )
}

function RunTable({ label, rows, controller, typeIcons }: {
  label: string
  rows: readonly CloseoutRunRow[]
  controller: Controller
  typeIcons: ReadonlyMap<number, TypeIconSource>
}) {
  return (
    <Table label={label} columns={RUN_COLUMNS} widths={RUN_WIDTHS}>
      {rows.map((row) => <RunTableRow key={row.id} row={row} controller={controller} typeIcon={typeIcons.get(row.id) ?? row} />)}
    </Table>
  )
}

function RunTableRow({ row, controller, typeIcon }: { row: CloseoutRunRow; controller: Controller; typeIcon: TypeIconSource }) {
  const ref = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    if (row.status === 'moving') ref.current?.scrollIntoView?.({ block: 'nearest' })
  }, [row.status])
  return (
    <tr ref={ref} data-now={row.status === 'moving' ? '' : undefined}>
      <td><ItemId id={row.id} item={typeIcon} href={controller.getWorkItemUrl(row.id)} /></td>
      <td>
        <Box sx={ellipsisSx}>{row.title}</Box>
        {row.why ? <Typography variant="body-sm" color="text.secondary" sx={{ mt: 0.25 }}>{row.why}</Typography> : null}
      </td>
      <td><MoveLabel from={controller.nameOf(row.from)} to={controller.nameOf(row.to)} /></td>
      <td><RunStatus status={row.status} /></td>
    </tr>
  )
}

// ─── Loading ─────────────────────────────────────────────────────────────────

function closingSubtitle(dialog: CloseoutDialogState, teamName: string): string {
  const timing = describeCloseoutTiming(getCloseoutTiming(dialog.closing))
  return [teamName, sprintRange(dialog.closing), timing].filter(Boolean).join(' · ')
}

function LoadingStep({ controller, dialog, headingId, teamName }: StepProps) {
  const next = getNextIteration(controller.iterations, dialog.closing)
  return (
    <>
      <DialogHeader
        headingId={headingId}
        icon={svgReschedule}
        heading={`Close out ${dialog.closing.name}`}
        subtitle={closingSubtitle(dialog, teamName)}
        onClose={controller.close}
      />
      <DialogBody busy>
        <LoadingRows
          message={`Reading ${dialog.closing.name}${next ? ` and ${next.name}` : ''} from Azure DevOps…`}
          detail="Every item in the sprint under the team's area path, including work the board doesn't show."
        />
      </DialogBody>
      <DialogFooter summary={<Typography variant="body-sm">Nothing changes until you review and confirm.</Typography>}>
        <Button onClick={controller.close}>Cancel</Button>
        <Button variant="contained" disabled>Move items</Button>
      </DialogFooter>
    </>
  )
}

// ─── Review ──────────────────────────────────────────────────────────────────

type ReviewProps = StepProps & {
  openGroups: Record<GroupKey, boolean>
  onToggleGroup: (group: GroupKey) => void
  onApply: () => void
}

function ReviewStep({ controller, dialog, headingId, teamName, openGroups, onToggleGroup, onApply }: ReviewProps) {
  const theme = useTheme()
  const warnId = useId()
  const [menu, setMenu] = useState<{ anchor: HTMLElement; row: CloseoutRow } | null>(null)
  const { plan, selection, targetPath, closing } = dialog
  const { nameOf, noWriteAccess } = controller
  const timing = getCloseoutTiming(closing)
  const target = dialog.destinations.find((destination) => samePath(destination.path, targetPath))
  const targetName = target?.name ?? nameOf(targetPath)
  const targetStarted = target ? getStartedOn(target) : null
  const order = dialog.destinations.map((destination) => destination.path)
  const closingOptions = controller.closeableSprints.some((sprint) => samePath(sprint.path, closing.path))
    ? controller.closeableSprints
    : [closing, ...controller.closeableSprints]

  const moves = plan ? getCloseoutMoves(plan, selection, targetPath) : []
  const staying = plan ? getStayingUnfinished(plan, selection, targetPath) : []
  const candidates = plan ? getMovableRows(plan).length : 0
  const early = timing.status === 'early'
  const blocked = !plan || noWriteAccess || (early && !dialog.ackEarly) || !targetPath || moves.length === 0
  const why = !plan
    ? ''
    : noWriteAccess
      ? 'Needs write access to work items'
      : early && !dialog.ackEarly
        ? `Confirm closing ${closing.name} early to continue`
        : !targetPath
          ? `There's no sprint after ${closing.name} to move work to`
          : moves.length === 0
            ? candidates ? 'Nothing selected' : `${closing.name} has nothing to carry over or backport`
            : staying.length
              ? `${plural(staying.length, 'unfinished item')} will stay in ${closing.name}`
              : ''

  const menuRow = menu?.row
  const menuCurrent = plan && menuRow ? getCarryDestination(plan, selection, targetPath, menuRow.item.id) : null
  const menuDefault = plan && menuRow?.parentRowId && selection.checked[menuRow.parentRowId]
    ? getCarryDestination(plan, selection, targetPath, menuRow.parentRowId) ?? targetPath
    : targetPath
  const chooseDestination = (path: string | null) => {
    if (menuRow) {
      if (path === null) controller.setChecked([menuRow.item.id], false)
      // The default (the target, or the parent's destination) stays a default, so it follows later changes.
      else controller.setDestination(menuRow.item.id, samePath(path, menuDefault) ? null : path)
    }
    setMenu(null)
  }

  return (
    <>
      <DialogHeader
        headingId={headingId}
        icon={svgReschedule}
        heading={`Close out ${closing.name}`}
        subtitle={closingSubtitle(dialog, teamName)}
        onClose={controller.close}
      />
      <DialogBody>
        <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 2 }}>
          <Typography component="span" variant="body-md">Close</Typography>
          <Select
            size="small"
            aria-label="Sprint to close out"
            value={closing.path}
            onChange={(event) => controller.setClosing(String(event.target.value))}
            renderValue={() => <SprintChoice name={closing.name} detail={sprintRange(closing)} />}
          >
            {closingOptions.map((sprint) => (
              <MenuItem key={sprint.path} value={sprint.path} dense>
                <ListItemText primary={sprint.name} secondary={sprintRange(sprint)} />
              </MenuItem>
            ))}
          </Select>
          <Typography component="span" variant="body-md">and move unfinished work to</Typography>
          {dialog.destinations.length ? (
            <Select
              size="small"
              aria-label="Move unfinished work to"
              value={target ? target.path : ''}
              onChange={(event) => controller.setTarget(String(event.target.value))}
              renderValue={() => <SprintChoice name={targetName} detail={target ? describeDestinationDate(target) : ''} />}
            >
              {dialog.destinations.map((destination) => (
                <MenuItem key={destination.path} value={destination.path} dense>
                  <ListItemText primary={destination.name} secondary={describeDestinationDate(destination)} />
                </MenuItem>
              ))}
            </Select>
          ) : <Typography component="span" variant="body-md" color="text.secondary">no later sprint</Typography>}
        </Box>

        {noWriteAccess ? <NoWriteAccessAlert /> : null}
        {dialog.loadError ? (
          <Alert severity="error" role="alert" action={<Button size="small" onClick={controller.recheck}>Retry</Button>}>
            <strong>{closing.name} could not be read.</strong> {dialog.loadError}
          </Alert>
        ) : null}
        {early ? (
          <Alert severity="warning">
            <strong>{closing.name} still has {plural(timing.daysLeft, 'working day')} left</strong>, including today. It ends{' '}
            {formatWeekdayDate(timing.finish)}. Anything the team finishes before then would have counted in this sprint.
            <FormControlLabel
              sx={{ display: 'flex', mt: 1.5, ml: -1 }}
              label={`Close ${closing.name} early anyway`}
              slotProps={{ typography: { variant: 'body-sm', sx: { fontWeight: 600 } } }}
              control={<Checkbox checked={dialog.ackEarly} onChange={(_event, checked) => controller.setAckEarly(checked)} />}
            />
          </Alert>
        ) : null}
        {timing.status === 'ended' && targetStarted ? (
          <Alert severity="info">
            <strong>{targetName} started {formatWeekdayDate(targetStarted)}.</strong> Carried-over items will show under{' '}
            <strong>Added during sprint</strong> there.
          </Alert>
        ) : null}

        {plan ? (
          <ReviewPlan
            controller={controller}
            dialog={dialog}
            plan={plan}
            targetName={targetName}
            order={order}
            statusColor={(status) => getStatusColumnColor(status, theme.palette)}
            openGroups={openGroups}
            onToggleGroup={onToggleGroup}
            onOpenMenu={(anchor, row) => setMenu({ anchor, row })}
            menuRowId={menuRow?.item.id ?? null}
          />
        ) : null}
      </DialogBody>
      <DialogFooter
        summary={plan ? (
          <>
            <Typography variant="body-sm">
              <strong>{describeCloseoutMoves(moves, closing.name, nameOf, order)}</strong> Only <strong>Iteration Path</strong> changes.
              State, assignee and effort stay as they are.
            </Typography>
            <Typography component="div" variant="body-sm" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
              <Icon href={svgClock} />
              {dialog.checkedAt ? `Checked ${formatClock(dialog.checkedAt)}` : 'Not checked yet'} ·
              <Link component="button" type="button" variant="body-sm" onClick={controller.recheck}>Re-check</Link>
            </Typography>
            {why ? <Box id={warnId}><WarnLine>{why}</WarnLine></Box> : null}
          </>
        ) : null}
      >
        <Button onClick={controller.close}>Cancel</Button>
        <Button variant="contained" disabled={blocked} aria-describedby={why ? warnId : undefined} onClick={onApply}>
          {moves.length || candidates ? `Move ${plural(moves.length, 'item')}` : 'Nothing to move'}
        </Button>
      </DialogFooter>

      <Menu
        anchorEl={menu?.anchor}
        open={Boolean(menu)}
        onClose={() => setMenu(null)}
        slotProps={{ list: { 'aria-label': menuRow ? `Destination for ${menuRow.item.id}` : 'Destination' } }}
      >
        {dialog.destinations.map((destination) => (
          <MenuItem key={destination.path} dense selected={samePath(menuCurrent, destination.path)} onClick={() => chooseDestination(destination.path)}>
            <ListItemText primary={destination.name} secondary={describeDestinationDate(destination)} />
          </MenuItem>
        ))}
        <Divider />
        <MenuItem dense selected={!menuCurrent} onClick={() => chooseDestination(null)}>
          <ListItemText primary={`Stays in ${closing.name}`} secondary="Not carried over" />
        </MenuItem>
      </Menu>
    </>
  )
}

function SprintChoice({ name, detail }: { name: string; detail: string }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', alignItems: 'baseline', gap: 1.5 }}>
      <strong>{name}</strong>
      {detail ? <Typography component="span" variant="body-sm" color="text.secondary">{detail}</Typography> : null}
    </Box>
  )
}

function ReviewPlan({ controller, dialog, plan, targetName, order, statusColor, openGroups, onToggleGroup, onOpenMenu, menuRowId }: {
  controller: Controller
  dialog: CloseoutDialogState
  plan: SprintCloseoutPlan
  targetName: string
  order: readonly string[]
  statusColor: (status: WorkItemStatus) => string
  openGroups: Record<GroupKey, boolean>
  onToggleGroup: (group: GroupKey) => void
  onOpenMenu: (anchor: HTMLElement, row: CloseoutRow) => void
  menuRowId: number | null
}) {
  const { selection, targetPath, closing } = dialog
  const { nameOf } = controller
  const next = plan.next
  const timing = getCloseoutTiming(closing)
  const moves = getCloseoutMoves(plan, selection, targetPath)
  const staying = getStayingUnfinished(plan, selection, targetPath)
  const rows = new Map(getMovableRows(plan).map((row) => [row.item.id, row.item]))
  const effortOf = (ids: readonly { id: number }[]) => sumEffort(ids.map(({ id }) => rows.get(id) ?? {}))
  const carried = moves.filter((move) => move.kind === 'carry')
  const toTarget = carried.filter((move) => samePath(move.to, targetPath))
  const elsewhere = carried.filter((move) => !samePath(move.to, targetPath))
  const backported = moves.filter((move) => move.kind === 'backport')
  const doneAfter = plan.staysDone.length + backported.length
  const doneAfterEffort = sumEffort(plan.staysDone.map((row) => row.item)) + effortOf(backported)
  const targetIsNext = Boolean(next && samePath(next.path, targetPath))

  const selectAll = (group: CloseoutGroup) => {
    const ids = getCloseoutGroupIds(plan, group)
    return {
      total: ids.length,
      checked: ids.filter((id) => selection.checked[id]).length,
      onChange: (checked: boolean) => controller.setChecked(ids, checked),
    }
  }
  const group = (key: CloseoutGroup, heading: string, why: ReactNode, groupRows: readonly CloseoutRow[], footer?: ReactNode) => (
    <GroupSection
      key={key}
      heading={heading}
      count={groupRows.length}
      why={why}
      open={openGroups[key]}
      onToggle={() => onToggleGroup(key)}
      selectAll={key === 'carry' || key === 'hidden' || key === 'backport' ? selectAll(key) : undefined}
      footer={footer}
    >
      <Table label={heading} columns={REVIEW_COLUMNS} widths={REVIEW_WIDTHS}>
        {groupRows.map((row) => (
          <ReviewRow
            key={row.item.id}
            row={row}
            controller={controller}
            dialog={dialog}
            plan={plan}
            statusColor={statusColor}
            menuOpen={menuRowId === row.item.id}
            onOpenMenu={onOpenMenu}
          />
        ))}
      </Table>
    </GroupSection>
  )

  return (
    <>
      <Tiles>
        <Tile
          count={toTarget.length}
          label={<><Icon href={svgArrowRight} />{targetName}</>}
          color={statusColor('Active')}
          sub={`unfinished · ${effortOf(toTarget)} pts${elsewhere.length ? ` · +${describeDestinations(elsewhere, nameOf, order).join(', ')}` : ''}`}
        />
        <Tile
          count={backported.length}
          label={<><Icon href={svgArrowLeft} />into {closing.name}</>}
          color={statusColor('Done')}
          sub={next ? `done early in ${next.name} · ${effortOf(backported)} pts` : 'no next sprint'}
        />
        <Tile
          count={plan.staysDone.length}
          label="stay done"
          color={statusColor('New')}
          sub={staying.length
            ? <Box component="strong" sx={{ color: ATTENTION_TEXT }}>+ {plural(staying.length, 'unfinished item')} {staying.length === 1 ? 'stays' : 'stay'}</Box>
            : `in ${closing.name} · ${sumEffort(plan.staysDone.map((row) => row.item))} pts`}
        />
        <Tile count={plan.leftAlone.length} label="left alone" color={METER_TRACK_COLOR} sub="Removed state" />
      </Tiles>

      <Typography variant="body-sm" sx={{ display: 'flex', alignItems: 'flex-start', gap: 1.5 }}>
        <Box component="span" sx={{ display: 'inline-flex', pt: 0.25, color: 'var(--stratakit-color-icon-info-base)' }}><Icon href={svgInfo} /></Box>
        <span>
          Afterwards <strong>{closing.name}</strong> holds {plural(doneAfter, 'done item')} ({doneAfterEffort} pts)
          {staying.length ? <> and <strong>{plural(staying.length, 'unfinished item')}</strong></> : ' and nothing unfinished'}.{' '}
          <strong>{targetName}</strong> gets {plural(toTarget.length, 'more item')} ({effortOf(toTarget)} pts)
          {targetIsNext ? ` on top of ${plan.nextOpenCount} planned` : ''}.
        </span>
      </Typography>

      {plan.carry.length === 0 && plan.hidden.length === 0 ? <EmptyNote>Nothing unfinished in {closing.name}.</EmptyNote> : null}
      {plan.carry.length ? group('carry', 'Unfinished · carry over', 'Not in a Done state, so each one moves unless you uncheck it.', plan.carry) : null}
      {plan.hidden.length
        ? group('hidden', 'Not on the board · carry over', `In ${closing.name} under the team's area path, but the board doesn't show them.`, plan.hidden)
        : null}
      {next ? (
        plan.backport.length
          ? group(
            'backport',
            `Done in ${next.name} · backport`,
            timing.status === 'ended'
              ? `Already done in ${next.name}. Only items finished by ${formatSprintDate(timing.finish)}, while ${closing.name} was running, are checked.`
              : `Finished in ${next.name} while ${closing.name} was running. Backporting counts the effort where it happened.`,
            plan.backport,
            `Unfinished ${next.name} items stay in ${next.name}.`,
          )
          : <EmptyNote>Nothing in {next.name} is done yet, so there&apos;s nothing to backport.</EmptyNote>
      ) : null}
      {plan.staysDone.length ? group('staysDone', `Done · stays in ${closing.name}`, 'Already done. Nothing changes.', plan.staysDone) : null}
      {plan.leftAlone.length ? group('leftAlone', 'Left alone', 'Removed items keep their sprint.', plan.leftAlone) : null}
    </>
  )
}

function ReviewRow({ row, controller, dialog, plan, statusColor, menuOpen, onOpenMenu }: {
  row: CloseoutRow
  controller: Controller
  dialog: CloseoutDialogState
  plan: SprintCloseoutPlan
  statusColor: (status: WorkItemStatus) => string
  menuOpen: boolean
  onOpenMenu: (anchor: HTMLElement, row: CloseoutRow) => void
}) {
  const { selection, targetPath, closing } = dialog
  const { item } = row
  const carry = row.group === 'carry' || row.group === 'hidden'
  const movable = carry || row.group === 'backport'
  const checked = Boolean(selection.checked[item.id])
  const carryTo = carry ? getCarryDestination(plan, selection, targetPath, item.id) : null
  const off = carry ? !carryTo : row.group === 'backport' ? !checked : false

  let destination: ReactNode
  if (carry) {
    const name = carryTo ? controller.nameOf(carryTo) : `Stays in ${closing.name}`
    const changed = Boolean(carryTo && !samePath(carryTo, targetPath))
    destination = (
      <Button
        size="small"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-label={`Destination for ${item.id}: ${name}`}
        onClick={(event) => onOpenMenu(event.currentTarget, row)}
        startIcon={<Icon href={carryTo ? svgArrowRight : svgStatusWarning} />}
        endIcon={<Icon href={svgChevronDown} />}
        sx={{
          maxWidth: '100%',
          justifyContent: 'flex-start',
          color: !carryTo ? ATTENTION_TEXT : changed ? ACCENT_TEXT : undefined,
          fontWeight: !carryTo || changed ? 600 : undefined,
        }}
      >
        <Box component="span" sx={ellipsisSx}>{name}</Box>
      </Button>
    )
  } else if (row.group === 'backport') {
    destination = checked ? (
      <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, color: POSITIVE_TEXT, fontWeight: 600 }}>
        <Icon href={svgArrowLeft} />
        <Box component="span" sx={visuallyHiddenSx}>Into </Box>
        {closing.name}
      </Box>
    ) : <Quiet>Stays in {plan.next?.name}</Quiet>
  } else {
    destination = <Quiet>{row.group === 'leftAlone' ? 'Left alone' : 'Stays'}</Quiet>
  }

  const parentNote: CloseoutNote[] = row.parentRowId
    ? [{ tone: 'neutral', icon: 'parent', text: `Child of ${row.parentRowId}${followsParent(selection, row) ? ' · follows it' : ''}` }]
    : []
  const notes = [...row.notes.filter((note) => note.icon === 'hidden'), ...parentNote, ...row.notes.filter((note) => note.icon !== 'hidden')]

  return (
    <tr data-off={off ? '' : undefined}>
      <td data-check="">
        {movable ? (
          <Checkbox
            checked={checked}
            onChange={(_event, next) => controller.setChecked([item.id], next)}
            slotProps={{ input: { 'aria-label': `${row.group === 'backport' ? 'Backport' : 'Move'} ${item.id} ${item.title}` } }}
          />
        ) : null}
      </td>
      <td><ItemId id={item.id} item={item} href={controller.getWorkItemUrl(item.id)} /></td>
      <td>
        <Box sx={ellipsisSx}>{item.title}</Box>
        <Notes notes={notes} />
      </td>
      <td><Assignee identity={item.assignedTo} /></td>
      <td>
        <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 1, minWidth: 0 }}>
          <Box component="span" aria-hidden sx={{ width: 8, height: 8, flex: '0 0 auto', borderRadius: 999, bgcolor: statusColor(row.status) }} />
          <Box component="span" sx={ellipsisSx}>{item.state ?? '–'}</Box>
        </Box>
      </td>
      <td>{typeof item.effort === 'number' ? item.effort : '–'}</td>
      <td data-destination="">{destination}</td>
    </tr>
  )
}

// ─── Running ─────────────────────────────────────────────────────────────────

function RunningStep({ controller, dialog, headingId, typeIcons }: StepProps & { typeIcons: ReadonlyMap<number, TypeIconSource> }) {
  const run = dialog.run!
  const counts = countCloseoutRows(run.rows)
  const total = run.rows.length
  const done = counts.moved + counts.skipped + counts.failed
  const undo = run.mode === 'undo'
  const since = undo ? 'the close-out' : 'the review'
  return (
    <>
      <DialogHeader
        headingId={headingId}
        icon={svgRefresh}
        heading={`Moving ${plural(total, 'item')}${undo ? ' back' : ''}…`}
        subtitle={run.stopping ? 'Stopping after the current item…' : `${done} of ${total} done · each item is read again just before it moves`}
      />
      <DialogBody>
        <Box>
          <Box
            role="progressbar"
            aria-label="Items moved"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={done}
            aria-valuetext={`${done} of ${total} done`}
            sx={{ display: 'flex', height: 8, borderRadius: 999, overflow: 'hidden', bgcolor: METER_TRACK_COLOR }}
          >
            {RUN_SEGMENTS.map((segment) => (
              <Box key={segment.status} sx={{ width: `${total ? (counts[segment.status] / total) * 100 : 0}%`, bgcolor: segment.color, transition: 'width 160ms ease-out' }} />
            ))}
          </Box>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 4, mt: 2 }}>
            {[...RUN_SEGMENTS, { status: 'pending', label: 'Waiting', color: METER_TRACK_COLOR } as const].map((segment) => (
              <Typography key={segment.status} component="span" variant="body-sm" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
                <Box component="span" aria-hidden sx={{ width: 10, height: 10, borderRadius: 0.5, bgcolor: segment.color }} />
                {segment.label}{' '}
                <strong>{segment.status === 'pending' ? counts.pending + counts.moving : counts[segment.status]}</strong>
              </Typography>
            ))}
          </Box>
        </Box>
        <Box sx={{ border: BORDER, borderRadius: 1, overflow: 'hidden', flex: '0 0 auto' }}>
          <RunTable label={undo ? 'Items moving back' : 'Items moving'} rows={run.rows} controller={controller} typeIcons={typeIcons} />
        </Box>
      </DialogBody>
      <DialogFooter
        summary={dialog.escapeTried
          ? <WarnLine>A run can&apos;t be cancelled halfway. Stop finishes the current item and leaves the rest untouched.</WarnLine>
          : (
            <Typography variant="body-sm">
              The Sprint view reloads when the run finishes. Items someone changed since {since} are skipped, not overwritten.
            </Typography>
          )}
      >
        <Button onClick={controller.stop} disabled={run.stopping} startIcon={<Icon href={svgStop} />}>
          {run.stopping ? 'Stopping…' : 'Stop after this item'}
        </Button>
      </DialogFooter>
    </>
  )
}

// ─── Result ──────────────────────────────────────────────────────────────────

function ResultStep({ controller, dialog, headingId, typeIcons, openGroups, onToggleGroup }: StepProps & {
  typeIcons: ReadonlyMap<number, TypeIconSource>
  openGroups: Record<GroupKey, boolean>
  onToggleGroup: (group: GroupKey) => void
}) {
  const theme = useTheme()
  const run = dialog.run!
  const { nameOf, noWriteAccess } = controller
  const undo = run.mode === 'undo'
  const counts = countCloseoutRows(run.rows)
  const total = run.rows.length
  const moved = run.rows.filter((row) => row.status === 'moved')
  const problems = [...run.rows.filter((row) => row.status === 'failed'), ...run.rows.filter((row) => row.status === 'skipped')]
  const notStarted = run.rows.filter((row) => row.status === 'notstarted')
  const carried = moved.filter((row) => row.kind === 'carry')
  const backported = moved.filter((row) => row.kind === 'backport')
  const order = dialog.destinations.map((destination) => destination.path)
  const closingName = dialog.closing.name
  const warn = problems.length > 0 || notStarted.length > 0

  const heading = notStarted.length
    ? `Stopped after ${total - notStarted.length} of ${total}`
    : undo
      ? `Undo finished${problems.length ? ` · ${plural(problems.length, 'item')} to check` : ''}`
      : `${closingName} is closed out${problems.length ? ` · ${problems.length} to check` : ''}`
  const tally = [
    `${counts.moved} moved`,
    counts.skipped ? `${counts.skipped} skipped` : '',
    counts.failed ? `${counts.failed} failed` : '',
    counts.notstarted ? `${counts.notstarted} not started` : '',
  ].filter(Boolean).join(', ')

  const current = getCurrentIteration(controller.iterations)
  const closingIsCurrent = Boolean(current && samePath(current.path, dialog.closing.path))
  const nextIsCurrent = Boolean(current && samePath(getNextIteration(controller.iterations, dialog.closing)?.path, current.path))
  const intoCurrent = nextIsCurrent && current ? carried.filter((row) => samePath(row.to, current.path)) : []
  const sprintViewParts: ReactNode[] = []
  if (closingIsCurrent) {
    if (carried.length) sprintViewParts.push(<>carried-over items are under <strong>Removed from sprint</strong>, marked with where they went.</>)
    if (backported.length) sprintViewParts.push(<>Backported items are under <strong>Added during sprint</strong> in Done.</>)
  } else if (nextIsCurrent) {
    if (intoCurrent.length) sprintViewParts.push(<>carried-over items are under <strong>Added during sprint</strong> with a Rolled over tag.</>)
    if (backported.length) sprintViewParts.push(<>Backported items are under <strong>Removed from sprint</strong>, marked → {closingName}.</>)
  }

  return (
    <>
      <DialogHeader
        headingId={headingId}
        icon={warn ? svgStatusWarning : svgStatusSuccess}
        tone={warn ? 'attention' : 'positive'}
        heading={heading}
        subtitle={`Finished at ${formatClock(run.finishedAt ?? new Date())} · ${tally}`}
        onClose={controller.close}
      />
      <DialogBody>
        {noWriteAccess ? <NoWriteAccessAlert /> : null}
        <Tiles>
          {undo ? (
            <Tile count={moved.length} label="moved back" color={getStatusColumnColor('Active', theme.palette)} sub={`to where they were before ${formatClock(run.recordAt)}`} />
          ) : (
            <>
              <Tile
                count={carried.length}
                label={<><Icon href={svgArrowRight} />carried over</>}
                color={getStatusColumnColor('Active', theme.palette)}
                sub={describeDestinations(carried, nameOf, order).join(', ') || 'none'}
              />
              <Tile count={backported.length} label={<><Icon href={svgArrowLeft} />backported</>} color={getStatusColumnColor('Done', theme.palette)} sub={`into ${closingName}`} />
            </>
          )}
          <Tile count={counts.skipped} label="skipped" color="var(--stratakit-color-icon-attention-base)" sub={`changed after ${undo ? 'the close-out' : 'the review'}`} />
          <Tile count={counts.failed} label="failed" color="var(--stratakit-color-icon-critical-base)" sub="not moved · can be retried" />
          {notStarted.length ? <Tile count={notStarted.length} label="not started" color={METER_TRACK_COLOR} sub="stopped before these" /> : null}
        </Tiles>

        {problems.length ? (
          <GroupSection
            heading="Needs a look"
            count={problems.length}
            icon={svgStatusWarning}
            why={`${counts.failed ? 'Retry tries the failed items again. ' : ''}${counts.skipped ? 'Skipped items keep the change someone else made.' : ''}`}
          >
            <RunTable label="Needs a look" rows={problems} controller={controller} typeIcons={typeIcons} />
          </GroupSection>
        ) : null}
        {notStarted.length ? (
          <GroupSection heading="Not started" count={notStarted.length} icon={svgMinus} why={'Still where they were. "Move the remaining" picks up from here.'}>
            <RunTable label="Not started" rows={notStarted} controller={controller} typeIcons={typeIcons} />
          </GroupSection>
        ) : null}
        <GroupSection heading={undo ? 'Moved back' : 'Moved'} count={moved.length} open={openGroups.moved} onToggle={() => onToggleGroup('moved')}>
          <RunTable label={undo ? 'Moved back' : 'Moved'} rows={moved} controller={controller} typeIcons={typeIcons} />
        </GroupSection>

        {!undo && moved.length && current && sprintViewParts.length ? (
          <Alert severity="info">
            <strong>On the Sprint view now ({current.name}):</strong> {sprintViewParts.map((part, index) => <span key={index}>{index ? ' ' : ''}{part}</span>)}{' '}
            The banner there keeps <strong>Undo</strong> until you dismiss it.
          </Alert>
        ) : null}
      </DialogBody>
      <DialogFooter summary={undo ? null : <Typography variant="body-sm">Undo moves back only items nobody has changed since.</Typography>}>
        {!undo && moved.length && controller.lastCloseout?.at === run.recordAt ? (
          <Button aria-haspopup="dialog" startIcon={<Icon href={svgUndo} />} onClick={controller.openUndo}>Undo close-out…</Button>
        ) : null}
        {counts.failed ? (
          <Button startIcon={<Icon href={svgRefresh} />} disabled={noWriteAccess} onClick={controller.retryFailed}>Retry {counts.failed} failed</Button>
        ) : null}
        {notStarted.length ? (
          <Button startIcon={<Icon href={svgPlay} />} disabled={noWriteAccess} onClick={controller.continueRemaining}>
            Move the remaining {notStarted.length}
          </Button>
        ) : null}
        <Button variant="contained" onClick={controller.close}>Done</Button>
      </DialogFooter>
    </>
  )
}

// ─── Undo ────────────────────────────────────────────────────────────────────

function UndoStep({ controller, dialog, headingId }: StepProps) {
  const record = dialog.undoRecord
  const at = formatClock(record?.at ?? '')
  const heading = `Undo the ${dialog.closing.name} close-out?`
  const subtitle = `Moves items back to where they were before ${at}`
  if (dialog.step === 'loading') {
    return (
      <>
        <DialogHeader headingId={headingId} icon={svgUndo} heading={heading} subtitle={subtitle} onClose={controller.close} />
        <DialogBody busy>
          <LoadingRows message={`Reading ${plural(record?.moves.length ?? 0, 'moved item')} from Azure DevOps…`} />
        </DialogBody>
        <DialogFooter summary={<Typography variant="body-sm">Nothing changes until you review and confirm.</Typography>}>
          <Button onClick={controller.close}>Cancel</Button>
          <Button variant="contained" disabled>Move items back</Button>
        </DialogFooter>
      </>
    )
  }

  const rows = dialog.undoRows
  const changed = rows.filter((row) => row.changed)
  const movable = rows.filter((row) => !row.changed)
  const checked = movable.filter((row) => dialog.undoChecked[row.move.id])
  return (
    <>
      <DialogHeader headingId={headingId} icon={svgUndo} heading={heading} subtitle={subtitle} onClose={controller.close} />
      <DialogBody>
        {controller.noWriteAccess ? <NoWriteAccessAlert /> : null}
        {dialog.loadError ? (
          <Alert severity="error" role="alert" action={<Button size="small" onClick={controller.openUndo}>Retry</Button>}>
            <strong>The moved items could not be read.</strong> {dialog.loadError}
          </Alert>
        ) : null}
        {changed.length ? (
          <Alert severity="warning">
            <strong>{plural(changed.length, 'item')} changed after the close-out</strong>, so undo leaves {changed.length === 1 ? 'it' : 'them'} alone.
          </Alert>
        ) : null}
        {rows.length ? (
          <GroupSection
            heading="Move back"
            count={rows.length}
            why="Only Iteration Path changes, same as the close-out."
            selectAll={{
              total: movable.length,
              checked: checked.length,
              onChange: (next) => controller.setUndoChecked(movable.map((row) => row.move.id), next),
            }}
          >
            <Table label="Move back" columns={REVIEW_COLUMNS} widths={REVIEW_WIDTHS}>
              {rows.map((row) => <UndoRow key={row.move.id} row={row} controller={controller} checked={Boolean(dialog.undoChecked[row.move.id])} />)}
            </Table>
          </GroupSection>
        ) : null}
      </DialogBody>
      <DialogFooter
        summary={(
          <Typography variant="body-sm">
            <strong>Moves {plural(checked.length, 'item')} back.</strong> Each is read again first; anything changed since is skipped.
          </Typography>
        )}
      >
        <Button onClick={controller.close}>Cancel</Button>
        <Button variant="contained" disabled={!checked.length || controller.noWriteAccess} onClick={controller.applyUndo}>
          Move {plural(checked.length, 'item')} back
        </Button>
      </DialogFooter>
    </>
  )
}

function UndoRow({ row, controller, checked }: { row: CloseoutUndoRow; controller: Controller; checked: boolean }) {
  const { move, item } = row
  const now = item ? controller.nameOf(item.iterationPath) : ''
  const notes: CloseoutNote[] = row.changed
    ? [{ tone: 'attention', icon: 'late', text: item ? `Now in ${now}` : 'Deleted, or your token can no longer read it' }]
    : []
  return (
    <tr data-off={checked ? undefined : ''}>
      <td data-check="">
        <Checkbox
          checked={checked}
          disabled={row.changed}
          onChange={(_event, next) => controller.setUndoChecked([move.id], next)}
          slotProps={{ input: { 'aria-label': `Move ${move.id} back` } }}
        />
      </td>
      <td><ItemId id={move.id} item={item ?? move} href={controller.getWorkItemUrl(move.id)} /></td>
      <td>
        <Box sx={ellipsisSx}>{item?.title ?? move.title}</Box>
        <Notes notes={notes} />
      </td>
      <td><Assignee identity={item?.assignedTo} /></td>
      <td><ItemState state={item?.state} status={item?.status} /></td>
      <td>{typeof item?.effort === 'number' ? item.effort : '–'}</td>
      <td data-destination="">
        {row.changed
          ? <Quiet>Left alone{item ? ` · in ${now}` : ''}</Quiet>
          : <MoveLabel from={controller.nameOf(move.to)} to={controller.nameOf(move.from)} />}
      </td>
    </tr>
  )
}

// ─── Page pieces ─────────────────────────────────────────────────────────────

/** The Sprint view's reminder of the last close-out, which keeps Undo until it is dismissed. */
export function SprintCloseoutBanner({ controller, record, onShowMoved }: {
  controller: Controller
  record: CloseoutRecord
  onShowMoved: () => void
}) {
  const summary = describeCloseoutRun(record.moves.map((move) => ({ ...move, status: 'moved' as const })), controller.nameOf, [])
  return (
    <Alert
      severity="success"
      role="status"
      sx={{ m: 1, mb: 0 }}
      action={(
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Button size="small" onClick={onShowMoved}>Show moved items</Button>
          <Button size="small" aria-haspopup="dialog" startIcon={<Icon href={svgUndo} />} disabled={controller.running} onClick={controller.openUndo}>
            Undo close-out…
          </Button>
          <IconButton nativeButton size="small" label="Dismiss. Undo is no longer offered" onClick={controller.dismissLastCloseout}>
            <Icon href={svgDismiss} />
          </IconButton>
        </Box>
      )}
    >
      <strong>{record.stopped ? 'Stopped closing out' : 'Closed out'} {record.closingName} {formatWhen(record.at)}.</strong> {summary}
    </Alert>
  )
}

const NOTICE_DURATION_MS = 7000

/** Confirms an undo that moved everything back, since the dialog closes on its own then. */
export function SprintCloseoutNoticeToast({ notice, onClose }: { notice: SprintCloseoutNotice | null; onClose: () => void }) {
  if (!notice) return null
  return (
    <Snackbar
      key={notice.id}
      open
      anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      autoHideDuration={NOTICE_DURATION_MS}
      onClose={(_event, reason) => {
        if (reason !== 'clickaway') onClose()
      }}
    >
      <Alert
        severity="success"
        // StrataKit's Alert is a plain group by default; a toast has to announce itself.
        role="alert"
        onClose={onClose}
        sx={{ width: '100%', maxWidth: 560, boxShadow: 'var(--stratakit-shadow-surface-lg)' }}
      >
        <strong>{notice.message}</strong>
        {notice.detail ? <Typography variant="body-sm" sx={{ mt: 0.5 }}>{notice.detail}</Typography> : null}
      </Alert>
    </Snackbar>
  )
}
