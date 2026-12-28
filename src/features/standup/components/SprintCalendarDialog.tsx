import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  FormGroup,
  FormLabel,
  IconButton,
  Link,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material'
import { useTheme } from '@mui/material/styles'
import { Icon } from '@stratakit/mui'
import svgAdd from '@stratakit/icons/add.svg'
import svgCalendar from '@stratakit/icons/calendar.svg'
import svgDismiss from '@stratakit/icons/dismiss.svg'
import svgChevronLeft from '@stratakit/icons/chevron-left.svg'
import svgChevronRight from '@stratakit/icons/chevron-right.svg'
import svgEdit from '@stratakit/icons/edit.svg'
import svgMinus from '@stratakit/icons/minus.svg'
import svgWindowPopout from '@stratakit/icons/window-popout.svg'
import type { AdoQueryEngine, SprintDaysOff, SprintDaysOffChange, SprintDaysOffTarget, TeamIterationOption, TeamMember } from '../../../ado/queryEngine'
import type { CurrentUser } from '../../../ado/currentUserApi'
import { resolveIterationOwnerTeamName, sprintCapacityUrl } from '../../../ado/teamIterationsApi'
import { getTeamProfileLabel, type TeamProfile } from '../../../appSettings'
import { toErrorMessage } from '../hooks/queryErrors'
import { useAdditionalCalendarTeams } from '../hooks/useAdditionalCalendarTeams'
import type { UndoableWrite } from '../hooks/useWorkItemEditor'
import { formatDateKey, formatDateLabel, parseDateOnly } from '../utils/dateOnly'
import { formatSprintDateRange } from '../utils/sprintDates'
import {
  addCalendarDays,
  findCalendarMember,
  formatCalendarDate,
  getCalendarDays,
  getCalendarSprintSegments,
  getIterationsForRange,
  getSprintDaysOffChangeCount,
  getSprintMemberPreview,
  getSprintMembersOff,
  getSprintWorkingDays,
  splitCalendarRangeBySprint,
  startOfCalendarWeek,
  type CalendarRange,
  type CalendarSprintSegment,
} from '../utils/sprintCalendar'
import { undoSavedChanges } from '../utils/undoSavedChanges'
import { AdoAvatar } from './AdoAvatar'
import { visuallyHiddenSx } from './developmentCardDisplay'
import { getFirstName } from './standupOrder'
import { TipLines } from './TipLines'
import { useWorkItemEditing } from './workItemEditingContext'

export type SprintCalendarEngine = Pick<AdoQueryEngine,
  'getTeamMembers' | 'getCurrentUser' | 'getTeamIterations' | 'getSprintDaysOffForCalendar' | 'updateSprintDaysOff'>

type Props = {
  onClose: () => void
  onSaved: () => void
  queryEngine: SprintCalendarEngine
  team: TeamProfile
  teamOptions: readonly TeamProfile[]
  iterations: TeamIterationOption[]
  /** "YYYY-MM-DD" day to open on, such as a sprint's first day; defaults to today. */
  initialDate?: string
}

type SprintLoadState =
  | { status: 'loading' }
  | { status: 'ready'; daysOff: SprintDaysOff }
  | { status: 'error'; message: string }

type MemberLoadState =
  | { status: 'loading' }
  | { status: 'ready'; members: TeamMember[]; currentUser: CurrentUser | null }
  | { status: 'error'; message: string }

type SaveState =
  | { status: 'saving' }
  | { status: 'saved' }
  | { status: 'error'; message: string }

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const TEAM_OFF_BACKGROUND = 'var(--stratakit-color-bg-attention-muted)'

function sprintKey(team: TeamProfile, iteration: TeamIterationOption): string {
  return JSON.stringify([team.id, iteration.id ?? iteration.path])
}

function getRecipients(state: MemberLoadState) {
  if (state.status !== 'ready') return []
  const me = state.currentUser ? findCalendarMember(state.members, state.currentUser) : undefined
  return [
    { key: 'me', label: me ? `Me (${me.displayName})` : 'Me', member: me },
    { key: 'team', label: 'Whole team', member: undefined },
    ...state.members
      .filter((member) => member !== me)
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((member) => ({
        key: `member:${member.id ?? member.uniqueName ?? member.displayName}`,
        label: member.displayName,
        member,
      })),
  ]
}

type CalendarMember = ReturnType<typeof getSprintMembersOff>[number]

function MemberLabel({ member: { identity, name }, roster, compact = false }: {
  member: CalendarMember
  roster: readonly TeamMember[]
  compact?: boolean
}) {
  const person = findCalendarMember(roster, identity)
  const parts = name.split(/\s+/)
  const lastInitial = parts.length > 1 ? parts.at(-1)!.charAt(0) : ''
  const size = compact ? 16 : 30
  return (
    <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: compact ? 0.5 : 1, minWidth: 0 }}>
      <AdoAvatar
        alt=""
        aria-hidden="true"
        src={person?.imageUrl ?? identity.imageUrl}
        descriptor={person?.descriptor}
        sx={{ width: size, height: size, fontSize: compact ? 9 : 11, flexShrink: 0 }}
      >
        {`${name.charAt(0)}${lastInitial}`.toUpperCase()}
      </AdoAvatar>
      <Typography component="span" variant={compact ? 'caption' : 'body-sm'} noWrap={compact}>
        {compact ? getFirstName(name) : name}
      </Typography>
    </Box>
  )
}

function getDateLabel(date: Date): string {
  return formatCalendarDate(date, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
}

function getWindowLabel(start: Date, finish: Date): string {
  const startHasYear = start.getFullYear() !== finish.getFullYear()
  const startLabel = formatCalendarDate(start, { month: 'short', day: 'numeric', ...(startHasYear ? { year: 'numeric' } : {}) })
  const finishLabel = formatCalendarDate(finish, { month: 'short', day: 'numeric', year: 'numeric' })
  return `${startLabel} – ${finishLabel}`
}

function getSprintRangeLabel(iteration: TeamIterationOption): string {
  const start = parseDateOnly(iteration.startDate)
  const finish = parseDateOnly(iteration.finishDate)
  if (!start || !finish) return 'Sprint dates unavailable'
  return `${formatCalendarDate(start, { month: 'short', day: 'numeric' })} – ${formatCalendarDate(finish, { month: 'short', day: 'numeric' })}`
}

function getCalendarDay(
  date: Date,
  team: TeamProfile,
  iterations: readonly TeamIterationOption[],
  states: Readonly<Record<string, SprintLoadState>>,
) {
  const key = formatDateKey(date)
  const candidates = iterations.filter((iteration) => {
    const start = iteration.startDate?.slice(0, 10)
    const finish = iteration.finishDate?.slice(0, 10)
    return start && finish && start <= key && key <= finish
  })
  if (candidates.length !== 1) return { iteration: null, state: null, teamOff: false, members: [] }
  const iteration = candidates[0]
  const state = states[sprintKey(team, iteration)] ?? { status: 'loading' as const }
  if (state.status !== 'ready') return { iteration, state, teamOff: false, members: [] }
  return {
    iteration,
    state,
    teamOff: state.daysOff.teamDays.includes(key),
    members: getSprintMembersOff(state.daysOff, key),
  }
}

function getDayAriaLabel(
  date: Date,
  iteration: TeamIterationOption | null,
  state: SprintLoadState | null,
  teamOff: boolean,
  names: string[],
): string {
  const parts = [getDateLabel(date)]
  if (formatDateKey(date) === formatDateKey(new Date())) parts.push('Today')
  parts.push(iteration?.name ?? 'No sprint')
  if (date.getDay() === 0 || date.getDay() === 6) parts.push('Weekend')
  else if (state?.status === 'loading') parts.push('Loading days off')
  else if (state?.status === 'error') parts.push('Days off unavailable')
  else if (teamOff) parts.push('Whole team off')
  else if (names.length) parts.push(`${names.length} ${names.length === 1 ? 'person' : 'people'} off: ${names.join(', ')}`)
  else if (state?.status === 'ready') parts.push('No days off')
  return parts.join(', ')
}

function getSegmentColumns(segment: CalendarSprintSegment, weekStart: Date): [number, number] {
  const from = parseDateOnly(segment.startDate)!
  const to = parseDateOnly(segment.finishDate)!
  const startColumn = Math.round((from.getTime() - weekStart.getTime()) / 86_400_000) + 1
  const finishColumn = Math.round((to.getTime() - weekStart.getTime()) / 86_400_000) + 1
  return [startColumn, finishColumn]
}

function getSegmentStatus(changes: number | null, progress: SaveState | undefined) {
  if (progress?.status === 'saving') return 'Saving…'
  if (progress?.status === 'saved') return 'Saved'
  if (progress?.status === 'error') return 'Not saved'
  if (changes === null) return null
  if (changes === 0) return 'No change'
  return `${changes} ${changes === 1 ? 'day' : 'days'}`
}

function DateRangeFields({ range, disabled, onChange }: {
  range: CalendarRange
  disabled: boolean
  onChange: (range: CalendarRange) => void
}) {
  const [validate, setValidate] = useState(false)
  const { startDate, finishDate } = range
  const startError = validate && !startDate ? 'Enter a start date.' : undefined
  const finishError = validate && !finishDate ? 'Enter an end date.'
    : validate && startDate > finishDate ? 'Choose a date on or after the start.' : undefined
  return (
    <Stack direction="row" aria-live="polite" onBlur={() => setValidate(true)} onInvalid={() => setValidate(true)}
      sx={{ gap: 2, flexWrap: 'wrap', '& > *': { flex: '1 1 9rem' } }}>
      <TextField
        type="date"
        name="from"
        label="From"
        value={startDate}
        required
        disabled={disabled}
        error={Boolean(startError)}
        helperText={startError}
        onChange={(event) => {
          const value = event.target.value
          setValidate(false)
          onChange({ startDate: value, finishDate: value > finishDate ? value : finishDate })
        }}
      />
      <TextField
        type="date"
        name="through"
        label="Through"
        value={finishDate}
        required
        disabled={disabled}
        slotProps={{ htmlInput: { min: startDate } }}
        error={Boolean(finishError)}
        helperText={finishError}
        onChange={(event) => {
          setValidate(false)
          onChange({ startDate, finishDate: event.target.value })
        }}
      />
    </Stack>
  )
}

export function SprintCalendarDialog({ onClose, onSaved, queryEngine, team, teamOptions, iterations, initialDate }: Props) {
  const notifyUndoable = useWorkItemEditing()?.editor.notifyUndoable
  const theme = useTheme()
  const fullScreen = useMediaQuery(theme.breakpoints.down('sm'))
  const teamChoiceId = useId()
  const today = useMemo(() => new Date(), [])
  const [openDate] = useState(() => (initialDate ? parseDateOnly(initialDate) : null) ?? today)
  const [windowStart, setWindowStart] = useState(() => startOfCalendarWeek(openDate))
  const [selectedDate, setSelectedDate] = useState(() => formatDateKey(openDate))
  const [tooltipDate, setTooltipDate] = useState<string | null>(null)
  const [range, setRange] = useState<CalendarRange | null>(null)
  const [action, setAction] = useState<SprintDaysOffChange['action']>('add')
  const [recipientKey, setRecipientKey] = useState<string | null>('me')
  const [sprintStates, setSprintStates] = useState<Record<string, SprintLoadState>>({})
  const [memberState, setMemberState] = useState<MemberLoadState>({ status: 'loading' })
  const [memberRetry, setMemberRetry] = useState(0)
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [saveStates, setSaveStates] = useState<Record<string, SaveState>>({})
  const [dirty, setDirty] = useState(false)
  const [discardPrompt, setDiscardPrompt] = useState(false)
  const [operation, setOperation] = useState<'save' | 'undo' | null>(null)
  const [lastSave, setLastSave] = useState<UndoableWrite | null>(null)
  const [undoFeedback, setUndoFeedback] = useState<{ severity: 'success' | 'error'; message: string } | null>(null)
  const busy = operation !== null
  const dayButtons = useRef(new Map<string, HTMLButtonElement>())
  const lastRefresh = useRef(new Map<string, number>())
  const days = useMemo(() => getCalendarDays(windowStart, 28), [windowStart])
  const windowEnd = days[27]
  const visibleIterations = useMemo(
    () => getIterationsForRange(iterations, days[0], windowEnd),
    [iterations, days, windowEnd],
  )
  const fromDate = range?.startDate ?? selectedDate
  const throughDate = range?.finishDate ?? selectedDate
  const recipients = useMemo(() => getRecipients(memberState), [memberState])
  const recipient = recipients.find(({ key }) => key === recipientKey) ?? null
  const target: SprintDaysOffTarget | null = recipient?.key === 'team'
    ? { kind: 'team' }
    : recipient?.member?.id ? { kind: 'member', memberId: recipient.member.id } : null
  const additional = useAdditionalCalendarTeams(queryEngine, team, teamOptions, action === 'add' ? recipient?.member : undefined)
  const multiTeam = additional.selected.length > 0
  const iterationError = additional.selected.find((entry) => entry.status === 'error')
  const checkingTeam = additional.selected.find((entry) => entry.status === 'loading')

  function teamLabel(profile: TeamProfile) {
    const sameName = teamOptions.filter((other) => other.id !== profile.id && other.displayName === profile.displayName)
    if (!sameName.length) return profile.displayName
    const label = getTeamProfileLabel(profile)
    return sameName.some((other) => getTeamProfileLabel(other) === label)
      ? `${label} · ${resolveIterationOwnerTeamName(profile)}` : label
  }

  const ranges = useMemo(() => {
    const destinations = [
      { team, iterations, memberId: undefined },
      ...additional.selected.filter((entry) => entry.status === 'ready'),
    ]
    return destinations.map(({ team, iterations, memberId }) => ({
      team, memberId, ...splitCalendarRangeBySprint(fromDate, throughDate, iterations),
    }))
  }, [team, iterations, additional.selected, fromDate, throughDate])
  const rangeError = ranges.find(({ error }) => error)
  const requiredIterations = useMemo(() => {
    const byId = new Map(visibleIterations.map((iteration) => [sprintKey(team, iteration), { team, iteration }]))
    for (const { team, segments } of ranges) {
      for (const { iteration } of segments) byId.set(sprintKey(team, iteration), { team, iteration })
    }
    return byId
  }, [team, ranges, visibleIterations])
  const review = ranges.flatMap(({ team, memberId, segments }) => {
    const destination: SprintDaysOffTarget | null = memberId ? { kind: 'member', memberId } : target
    if (!destination) return []
    return segments.map((segment) => {
      const key = sprintKey(team, segment.iteration)
      const state = sprintStates[key]
      const changes = state?.status === 'ready' ? getSprintDaysOffChangeCount(segment, state.daysOff, destination, action) : null
      const label = multiTeam ? `${teamLabel(team)} · ${segment.iteration.name}` : segment.iteration.name
      return { team, target: destination, segment, key, label, state, changes, progress: saveStates[key] }
    })
  })
  const failed = review.filter(({ progress }) => progress?.status === 'error')
  const saved = !busy && !rangeError && !failed.length && review.some(({ progress }) => progress?.status === 'saved')
  const pending = (failed.length ? failed : review).filter(({ changes }) => changes !== 0)
  const readError = pending.find(({ state }) => state?.status === 'error')
  const ready = !checkingTeam && !iterationError && pending.every(({ state }) => state?.status === 'ready')
  const missingCapacity = ready && pending.find(({ changes }) => changes === null)
  const canSave = Boolean(target && !rangeError && ready && !missingCapacity
    && pending.length && !busy && !saved)
  const isTeam = target?.kind === 'team'
  const savedMessage = `Time off ${action === 'add' ? 'added' : 'removed'} for ${isTeam ? 'the whole team' : recipientKey === 'me' ? 'you' : recipient?.label}${multiTeam ? ' on all selected teams' : ''}.`

  function submitLabel() {
    if (operation === 'undo') return 'Undoing…'
    if (busy) return 'Saving…'
    if (failed.length) return failed.length === 1 ? `Retry ${failed[0].label}` : 'Retry failed sprints'
    if (multiTeam) {
      if (!canSave) return 'Add time off'
      const count = new Set(pending.map(({ team }) => team.id)).size
      return count === 1 ? `Add to ${teamLabel(pending[0].team)}` : `Add time off to ${count} teams`
    }
    const changeCount = pending.reduce((total, entry) => total + (entry.changes ?? 0), 0)
    const dayLabel = isTeam ? 'team day' : 'day'
    const daysLabel = changeCount > 1 ? `${changeCount} ${dayLabel}s off` : `${dayLabel} off`
    return `${action === 'add' ? 'Add' : 'Remove'} ${daysLabel}`
  }

  useEffect(() => {
    setTooltipDate(null)
  }, [windowStart])

  useEffect(() => {
    let active = true
    setMemberState({ status: 'loading' })
    Promise.all([queryEngine.getTeamMembers(team), queryEngine.getCurrentUser(team)])
      .then(([members, currentUser]) => {
        if (active) {
          setMemberState({ status: 'ready', members, currentUser })
        }
      })
      .catch((error: unknown) => {
        if (active) setMemberState({ status: 'error', message: error instanceof Error ? error.message : 'Team members could not be loaded.' })
      })

    return () => { active = false }
  }, [queryEngine, team, memberRetry])

  useEffect(() => {
    let active = true
    for (const [key, { team, iteration }] of requiredIterations) {
      const forceRefresh = lastRefresh.current.get(key) !== refreshNonce
      if (forceRefresh) {
        lastRefresh.current.set(key, refreshNonce)
        setSprintStates((previous) => ({ ...previous, [key]: { status: 'loading' } }))
      }
      queryEngine.getSprintDaysOffForCalendar(team, iteration, { forceRefresh }).then(
        (daysOff) => {
          if (active) setSprintStates((previous) => ({ ...previous, [key]: { status: 'ready', daysOff } }))
        },
        (error: unknown) => {
          if (active) {
            setSprintStates((previous) => ({
              ...previous,
              [key]: { status: 'error', message: error instanceof Error ? error.message : 'Sprint days off could not be loaded.' },
            }))
          }
        },
      )
    }

    return () => { active = false }
  }, [queryEngine, requiredIterations, refreshNonce])

  useEffect(() => {
    setSaveStates({})
  }, [recipientKey, action, fromDate, throughDate, additional.selected])

  const selected = parseDateOnly(selectedDate) ?? today
  const selectedDay = getCalendarDay(selected, team, iterations, sprintStates)
  const selectedMembers = selectedDay.members
  const weekendSelected = selected.getDay() === 0 || selected.getDay() === 6
  const roster = memberState.status === 'ready' ? memberState.members : []
  const visibleErrors = visibleIterations.filter((iteration) => sprintStates[sprintKey(team, iteration)]?.status === 'error')
  const loadedSprints = visibleIterations.filter((iteration) => sprintStates[sprintKey(team, iteration)]?.status === 'ready')

  function changeWindow(weeks: number) {
    setWindowStart((current) => addCalendarDays(current, weeks * 7))
    selectDate(addCalendarDays(selected, weeks * 7))
  }

  function selectDate(date: Date, moveFocus = false) {
    const key = formatDateKey(date)
    setSelectedDate(key)
    if (failed.length && !range) {
      setRange({ startDate: selectedDate, finishDate: selectedDate })
    } else if (!dirty) {
      setRange(null)
    }
    if (moveFocus) {
      requestAnimationFrame(() => dayButtons.current.get(key)?.focus())
    }
  }

  function prepareRemoval(key: string) {
    setRecipientKey(key)
    setAction('remove')
    setRange(null)
  }

  function moveFocus(date: Date) {
    const start = windowStart
    const finish = windowEnd
    if (date < start) setWindowStart(addCalendarDays(start, -7))
    else if (date > finish) setWindowStart(addCalendarDays(start, 7))
    selectDate(date, true)
  }

  function handleDayKeyDown(event: KeyboardEvent<HTMLButtonElement>, date: Date) {
    let next: Date | null = null
    if (event.key === 'ArrowLeft') next = addCalendarDays(date, -1)
    else if (event.key === 'ArrowRight') next = addCalendarDays(date, 1)
    else if (event.key === 'ArrowUp') next = addCalendarDays(date, -7)
    else if (event.key === 'ArrowDown') next = addCalendarDays(date, 7)
    else if (event.key === 'Home') next = startOfCalendarWeek(date)
    else if (event.key === 'End') next = addCalendarDays(startOfCalendarWeek(date), 6)
    else if (event.key === 'PageUp') next = addCalendarDays(date, -7)
    else if (event.key === 'PageDown') next = addCalendarDays(date, 7)
    if (!next) return
    event.preventDefault()
    moveFocus(next)
  }

  function requestClose() {
    if (busy) return
    if (dirty || failed.length) {
      setDiscardPrompt(true)
      return
    }
    closeCalendar()
  }

  function closeCalendar() {
    onClose()
    if (lastSave) notifyUndoable?.(lastSave)
  }

  async function undoLatestSave() {
    if (busy || !lastSave) return
    setOperation('undo')
    setLastSave(null)
    try {
      await lastSave.undo()
      setUndoFeedback({ severity: 'success', message: lastSave.undoneMessage })
    } catch (error) {
      setUndoFeedback({ severity: 'error', message: toErrorMessage(error, 'The days-off change could not be undone.') })
    } finally {
      setSaveStates({})
      setRefreshNonce((value) => value + 1)
      setOperation(null)
    }
  }

  async function saveDaysOff() {
    if (!canSave || !target) return
    setOperation('save')
    setUndoFeedback(null)
    let savedCount = 0
    const changes: Array<{ label: string; undo: () => Promise<void> }> = []

    for (const { team, target, key, segment, label } of pending) {
      setSaveStates((previous) => ({ ...previous, [key]: { status: 'saving' } }))
      const change: SprintDaysOffChange = {
        target,
        action,
        startDate: segment.startDate,
        finishDate: segment.finishDate,
      }
      try {
        const undo = await queryEngine.updateSprintDaysOff(team, segment.iteration, change)
        if (undo) changes.push({ label, undo })
        setSaveStates((previous) => ({ ...previous, [key]: { status: 'saved' } }))
        savedCount++
      } catch (error) {
        setSaveStates((previous) => ({
          ...previous,
          [key]: {
            status: 'error',
            message: error instanceof Error ? error.message : 'Azure DevOps could not save these days off.',
          },
        }))
      }
    }

    setOperation(null)
    setDirty(savedCount !== pending.length)
    if (changes.length) {
      setLastSave({
        message: savedCount === pending.length && !failed.length
          ? savedMessage
          : `Time off ${action === 'add' ? 'added' : 'removed'} for ${changes.map(({ label }) => label).join(', ')}.`,
        undo: () => undoSavedChanges(changes).finally(onSaved),
        undoneMessage: 'Days-off change undone.',
      })
    }
    if (savedCount > 0) {
      setRefreshNonce((value) => value + 1)
      onSaved()
    }
  }

  function renderCapacityLink(profile: TeamProfile, iteration: TeamIterationOption) {
    return (
      <Link
        href={sprintCapacityUrl(profile, iteration)}
        target="_blank"
        rel="noopener noreferrer"
        sx={{
          display: 'inline-flex', alignItems: 'center', gap: 0.5, maxWidth: '100%', overflowWrap: 'anywhere',
          minBlockSize: '1.5rem', '@media (pointer: coarse)': { minBlockSize: '2.75rem' },
        }}
      >
        {iteration.name} capacity
        <Icon href={svgWindowPopout} alt="" />
        <Box component="span" sx={visuallyHiddenSx}> for {teamLabel(profile)} in Azure DevOps (opens in a new tab)</Box>
      </Link>
    )
  }

  function renderEditStatus() {
    if (iterationError) {
      return (
        <Alert severity="warning" action={<Button type="button" size="small" onClick={() => additional.toggle(iterationError, true)}>Retry</Button>}>
          {teamLabel(iterationError.team)}: {iterationError.message}
        </Alert>
      )
    }
    if (readError) {
      return (
        <Alert severity="warning" action={<Button type="button" size="small" onClick={() => setRefreshNonce((value) => value + 1)}>Retry</Button>}>
          {readError.label} days off are unavailable.
          {readError.team.id !== team.id && readError.state?.status === 'error' ? ` ${readError.state.message}` : null}
        </Alert>
      )
    }
    if (missingCapacity) {
      return (
        <Alert severity="warning" role="status">
          {multiTeam ? `${teamLabel(missingCapacity.team)}: ` : null}
          This person needs exactly one capacity entry in Azure DevOps.
          <Stack direction="row" sx={{ mt: 1, gap: 1, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
            {renderCapacityLink(missingCapacity.team, missingCapacity.segment.iteration)}
            <Button type="button" size="small" onClick={() => setRefreshNonce((value) => value + 1)}>Recheck</Button>
          </Stack>
        </Alert>
      )
    }

    let message: string | undefined
    if (rangeError?.error) {
      if (!fromDate || !throughDate || throughDate < fromDate) return null
      message = !range && weekendSelected ? 'Select a weekday to edit time off.'
        : multiTeam ? `${teamLabel(rangeError.team)}: ${rangeError.error}` : rangeError.error
    } else if (checkingTeam) {
      message = `Checking sprints for ${teamLabel(checkingTeam.team)}…`
    } else if (!ready) {
      message = 'Checking sprint capacity…'
    } else if (!recipient) {
      message = 'Choose a person or the whole team from the list.'
    } else if (!pending.length) {
      message = multiTeam ? 'Already marked off on all selected teams.'
        : action === 'add' ? 'Already marked off. Choose Remove to change it.' : 'No time off to remove for these dates.'
    } else if (isTeam) {
      message = "This changes the whole team's working days, not individual entries."
    }
    return message ? <Typography variant="body-sm" color="text.secondary" role="status">{message}</Typography> : null
  }

  return (
    <>
      <Dialog
        open
        onClose={(_event, reason) => {
          if (reason === 'escapeKeyDown' && tooltipDate) setTooltipDate(null)
          else requestClose()
        }}
        fullScreen={fullScreen}
        fullWidth
        maxWidth="xl"
        scroll="paper"
        aria-labelledby="sprint-calendar-title"
        slotProps={{ paper: { sx: { height: { xs: '100%', md: '52rem' }, maxHeight: 'calc(100% - 48px)' } } }}
      >
        <DialogTitle id="sprint-calendar-title" sx={{ display: 'flex', alignItems: 'center', gap: 1.25, py: 1.25, px: 2 }}>
          <Icon href={svgCalendar} />
          <Typography component="span" variant="body-md" sx={{ fontWeight: 700 }}>Team calendar</Typography>
          <Typography component="span" variant="body-sm" color="text.secondary" sx={{ borderLeft: '1px solid', borderColor: 'divider', pl: 1.25 }}>
            {team.displayName} · Whole team
          </Typography>
          <IconButton label="Close calendar" onClick={requestClose} disabled={busy} sx={{ ml: 'auto' }}>
            <Icon href={svgDismiss} />
          </IconButton>
        </DialogTitle>
        <Divider />
        <DialogContent sx={{ p: { xs: 1, sm: 2 }, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Stack direction="row" sx={{ columnGap: 2, rowGap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
            <Stack direction="row" role="group" aria-label="Week navigation" sx={{ gap: 1, alignItems: 'center', flexShrink: 0 }}>
              <IconButton label="Previous week" onClick={() => changeWindow(-1)} size="small" disabled={busy}>
                <Icon href={svgChevronLeft} />
              </IconButton>
              <Button size="small" variant="outlined" disabled={busy} onClick={() => {
                const now = new Date()
                setWindowStart(startOfCalendarWeek(now))
                selectDate(now)
              }}>
                Today
              </Button>
              <IconButton label="Next week" onClick={() => changeWindow(1)} size="small" disabled={busy}>
                <Icon href={svgChevronRight} />
              </IconButton>
            </Stack>
            <Typography component="h2" variant="body-md" sx={{ fontWeight: 700 }}>
              {getWindowLabel(days[0], windowEnd)}
            </Typography>
            <Typography variant="body-sm" color="text.secondary" sx={{ ml: { sm: 'auto' } }}>
              Working days left / total · Includes today · Weekends excluded
            </Typography>
          </Stack>

          <Stack direction={{ xs: 'column', md: 'row' }} sx={{ gap: 2, minHeight: 0 }}>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              {iterations.length === 0 ? (
                <Alert severity="warning">No sprint dates are available for this team.</Alert>
              ) : visibleIterations.length === 0 ? (
                <Alert severity="info">No sprint overlaps these four weeks. Use the week controls to find a sprint.</Alert>
              ) : null}
              {visibleErrors.map((iteration) => {
                const state = sprintStates[sprintKey(team, iteration)]
                return (
                  <Alert
                    key={sprintKey(team, iteration)}
                    severity="error"
                    role="alert"
                    sx={{ mb: 1 }}
                    action={<Button size="small" disabled={busy} onClick={() => setRefreshNonce((value) => value + 1)}>Retry</Button>}
                  >
                    {iteration.name}: {state?.status === 'error' ? state.message : 'Days off could not be loaded.'}
                  </Alert>
                )
              })}
              {loadedSprints.length > 0 ? (
                <Stack direction={{ xs: 'column', sm: 'row' }} sx={{ gap: 1, mb: 1 }}>
                  {loadedSprints.map((iteration) => {
                    const state = sprintStates[sprintKey(team, iteration)]
                    const totals = state?.status === 'ready' ? getSprintWorkingDays(iteration, state.daysOff, today) : null
                    return (
                      <Box key={sprintKey(team, iteration)} sx={{
                        borderLeft: '3px solid',
                        borderColor: iteration.timeFrame === 'current' ? 'primary.main' : iteration.timeFrame === 'future' ? 'info.main' : 'divider',
                        pl: 1,
                        minWidth: 0,
                        flex: 1,
                      }}>
                        <Typography variant="body-sm" sx={{ fontWeight: 700 }}>{iteration.name} · {getSprintRangeLabel(iteration)}</Typography>
                        <Typography variant="body-sm" color="text.secondary">
                          {totals
                            ? `${totals.remaining} of ${totals.total} working days left${state.status === 'ready' && state.daysOff.teamDays.length ? ` · ${state.daysOff.teamDays.length} team days off` : ''}`
                            : 'Working days unavailable'}
                        </Typography>
                      </Box>
                    )
                  })}
                </Stack>
              ) : null}
              <Box sx={{
                display: 'grid',
                gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                gridTemplateRows: 'auto repeat(4, 1fr)',
                border: '1px solid',
                borderColor: 'divider',
                borderRadius: 1,
                overflow: 'hidden',
              }}>
                {WEEKDAYS.map((day) => (
                  <Typography key={day} variant="body-sm" component="div" sx={{
                    py: 0.5,
                    textAlign: 'center',
                    fontWeight: 700,
                    color: 'text.secondary',
                    borderBottom: '1px solid',
                    borderColor: 'divider',
                    bgcolor: 'action.hover',
                  }}>
                    {day}
                  </Typography>
                ))}
                {Array.from({ length: 4 }, (_value, weekIndex) => {
                  const week = days.slice(weekIndex * 7, weekIndex * 7 + 7)
                  const segments = getCalendarSprintSegments(iterations, week[0])
                  const bands = segments.map((segment) => {
                    const [from, to] = getSegmentColumns(segment, week[0])
                    return { segment, from, span: to - from + 1 }
                  })
                  return (
                    <Box key={formatDateKey(week[0])} sx={{ gridColumn: '1 / -1', display: 'grid', gridTemplateRows: 'auto auto 1fr' }}>
                      <Stack direction="row" sx={{ justifyContent: 'space-between', alignItems: 'center', px: 0.75, pt: 0.5 }}>
                        <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                          {formatCalendarDate(week[0], { month: 'long', year: 'numeric' })}
                        </Typography>
                      </Stack>
                      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', minHeight: '1.25rem' }}>
                        {bands.map(({ segment, from, span }) => (
                          <Typography key={`${sprintKey(team, segment.iteration)}-${segment.startDate}`} variant="caption" sx={{
                            gridColumn: `${from} / span ${span}`,
                            minWidth: 0,
                            px: 0.6,
                            py: 0.25,
                            borderLeft: '3px solid',
                            borderColor: segment.iteration.timeFrame === 'current' ? 'primary.main' : segment.iteration.timeFrame === 'future' ? 'info.main' : 'text.secondary',
                            bgcolor: 'action.hover',
                            color: segment.iteration.timeFrame === 'current' ? 'primary.main' : segment.iteration.timeFrame === 'future' ? 'info.main' : 'text.secondary',
                            fontWeight: 700,
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }} aria-label={`${segment.iteration.name}, ${getSprintRangeLabel(segment.iteration)}`}>
                            {segment.iteration.name}
                            {segment.startDate === segment.iteration.startDate?.slice(0, 10) ? ' · starts' : ''}
                            {segment.finishDate === segment.iteration.finishDate?.slice(0, 10) ? ' · ends' : ''}
                          </Typography>
                        ))}
                      </Box>
                      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', minHeight: { xs: '4rem', sm: '6.5rem' } }}>
                        {week.map((date) => {
                          const dateKey = formatDateKey(date)
                          const data = getCalendarDay(date, team, iterations, sprintStates)
                          const todayMatch = dateKey === formatDateKey(today)
                          const selectedMatch = dateKey === selectedDate
                          const weekend = date.getDay() === 0 || date.getDay() === 6
                          const { members } = data
                          const names = members.map(({ name }) => name)
                          const preview = getSprintMemberPreview(members)
                          const dayButton = (
                            <Button
                              ref={(element) => {
                                if (element) dayButtons.current.set(dateKey, element)
                                else dayButtons.current.delete(dateKey)
                              }}
                              variant="text"
                              disabled={busy}
                              aria-label={getDayAriaLabel(date, data.iteration, data.state, data.teamOff, names)}
                              aria-pressed={selectedMatch}
                              aria-current={todayMatch ? 'date' : undefined}
                              tabIndex={selectedMatch ? 0 : -1}
                              onClick={() => selectDate(date)}
                              onKeyDown={(event) => handleDayKeyDown(event, date)}
                              sx={{
                                minWidth: 0,
                                height: 'auto',
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'flex-start',
                                justifyContent: 'flex-start',
                                gap: 0.25,
                                p: { xs: 0.35, sm: 0.7 },
                                borderRadius: 0,
                                borderRight: date.getDay() === 6 ? 0 : '1px solid',
                                borderLeft: date.getDate() === 1 ? '2px solid' : 0,
                                borderBottom: weekIndex < 3 ? '1px solid' : 0,
                                borderColor: 'divider',
                                bgcolor: data.teamOff ? TEAM_OFF_BACKGROUND : weekend ? 'action.hover' : 'background.paper',
                                color: weekend ? 'text.secondary' : 'text.primary',
                                outline: selectedMatch ? '2px solid' : 'none',
                                outlineColor: selectedMatch ? 'primary.main' : undefined,
                                outlineOffset: '-2px',
                                '&:hover': { bgcolor: data.teamOff ? TEAM_OFF_BACKGROUND : 'action.selected' },
                                '&:focus-visible': { zIndex: 1, outline: '3px solid', outlineColor: 'info.main', outlineOffset: '-3px' },
                              }}
                            >
                              <Stack direction="row" sx={{ alignItems: 'center', gap: 0.45, minHeight: 22 }}>
                                <Typography component="span" variant="body-sm" sx={{
                                  fontWeight: todayMatch || selectedMatch ? 800 : 600,
                                  color: todayMatch ? 'primary.contrastText' : 'inherit',
                                  bgcolor: todayMatch ? 'primary.main' : 'transparent',
                                  borderRadius: '50%',
                                  width: 22,
                                  height: 22,
                                  display: 'grid',
                                  placeItems: 'center',
                                }}>
                                  {date.getDate()}
                                </Typography>
                                {todayMatch ? <Typography component="span" variant="caption" color="primary.main">Today</Typography> : null}
                                {date.getDate() === 1 ? <Typography component="span" variant="caption" color="text.secondary">{formatCalendarDate(date, { month: 'short' })}</Typography> : null}
                              </Stack>
                              {data.state?.status === 'loading' && !weekend ? (
                                <Typography variant="caption" color="text.secondary">Loading…</Typography>
                              ) : data.state?.status === 'error' && !weekend ? (
                                <Typography variant="caption" color="error">Unavailable</Typography>
                              ) : data.teamOff ? (
                                <Typography variant="caption" color="inherit" sx={{ fontWeight: 700 }}>Team off</Typography>
                              ) : members.length ? (
                                <>
                                  <Stack sx={{ display: { xs: 'none', sm: 'flex' }, minWidth: 0, width: '100%', gap: 0.25 }}>
                                    {preview.visible.map((member, index) => (
                                      <MemberLabel key={member.identity.id ?? member.identity.uniqueName ?? index} member={member} roster={roster} compact />
                                    ))}
                                    {preview.hiddenCount > 0 ? <Typography variant="caption" color="primary.main">+{preview.hiddenCount} more</Typography> : null}
                                  </Stack>
                                  <Typography variant="caption" noWrap sx={{ display: { xs: 'block', sm: 'none' }, fontWeight: 650 }}>
                                    {members.length} out
                                  </Typography>
                                </>
                              ) : null}
                            </Button>
                          )
                          return (
                            <Tooltip
                              key={dateKey}
                              open={tooltipDate === dateKey}
                              onOpen={names.length ? () => setTooltipDate(dateKey) : undefined}
                              onClose={() => setTooltipDate((current) => current === dateKey ? null : current)}
                              title={names.length ? (
                                <TipLines lines={data.teamOff ? ['Individual days off', ...names] : names} boldFirst={data.teamOff} />
                              ) : null}
                            >
                              {dayButton}
                            </Tooltip>
                          )
                        })}
                      </Box>
                    </Box>
                  )
                })}
              </Box>
            </Box>

            <Box component="section" aria-label="Day details" sx={{
              width: { xs: '100%', md: 352 },
              minWidth: 0,
              flexShrink: 0,
              borderLeft: { xs: 0, md: '1px solid' },
              borderTop: { xs: '1px solid', md: 0 },
              borderColor: 'divider',
              pl: { xs: 1, md: 4 },
              pr: 1,
              pt: { xs: 4, md: 0 },
              overflowWrap: 'break-word',
              // StrataKit sizes controls in a later layer. Leave room for both enlarged picker buttons.
              '@media (pointer: coarse)': {
                '& button, & input:not([type="checkbox"])': { minBlockSize: '2.75rem !important', minInlineSize: '2.75rem !important' },
                '& .MuiAutocomplete-inputRoot': { paddingInlineEnd: '6rem !important' },
              },
            }}>
              <Typography variant="headline-sm" render={<h2 />}>
                {getDateLabel(selected)}
              </Typography>
              <Typography variant="body-sm" color="text.secondary" sx={{ mt: 0.75 }}>
                {selectedDay.iteration ? (
                  <>{renderCapacityLink(team, selectedDay.iteration)} · {getSprintRangeLabel(selectedDay.iteration)}</>
                ) : 'No single sprint covers this date.'}
              </Typography>
              {selectedDay.state?.status === 'loading' ? (
                <Typography variant="body-sm" color="text.secondary" role="status" sx={{ mt: 3 }}>Loading days off…</Typography>
              ) : selectedDay.state?.status === 'error' ? (
                <Typography variant="body-sm" color="error" sx={{ mt: 3 }}>Days off unavailable.</Typography>
              ) : selectedDay.state?.status === 'ready' ? (
                <Stack sx={{ mt: 3, gap: 1.5 }}>
                  {selectedDay.teamOff ? (
                    <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', px: 2, py: 1, bgcolor: TEAM_OFF_BACKGROUND, borderRadius: 1 }}>
                      <Typography variant="body-sm" sx={{ fontWeight: 700 }}>Whole team off</Typography>
                      {memberState.status === 'ready' && !dirty ? (
                        <IconButton size="small" label="Edit the team's day off" disabled={busy} onClick={() => prepareRemoval('team')}>
                          <Icon href={svgEdit} />
                        </IconButton>
                      ) : null}
                    </Stack>
                  ) : null}
                  {selectedMembers.length > 0 ? (
                    <>
                      <Typography variant="body-sm" sx={{ fontWeight: 700 }}>
                        {selectedMembers.length} {selectedMembers.length === 1 ? 'person' : 'people'} off
                      </Typography>
                      <Stack component="ul" sx={{ listStyle: 'none', p: 0, m: 0, gap: 1, maxHeight: '10.5rem', overflowY: 'auto' }}>
                        {selectedMembers.map((member, index) => {
                          const option = member.identity.id && recipients.find((entry) => entry.member?.id === member.identity.id)
                          return (
                            <Stack component="li" key={member.identity.id ?? member.identity.uniqueName ?? index}
                              direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
                              <MemberLabel member={member} roster={roster} />
                              {option && !dirty ? (
                                <IconButton size="small" label={`Edit time off for ${member.name}`} disabled={busy} onClick={() => prepareRemoval(option.key)}>
                                  <Icon href={svgEdit} />
                                </IconButton>
                              ) : null}
                            </Stack>
                          )
                        })}
                      </Stack>
                    </>
                  ) : !selectedDay.teamOff && !weekendSelected ? (
                    <Typography variant="body-sm" color="text.secondary">No days off recorded.</Typography>
                  ) : null}
                </Stack>
              ) : null}

              <Divider sx={{ my: 4 }} />
              <Stack component="form" aria-labelledby="sprint-time-off-heading" sx={{ gap: 3 }}
                onSubmit={(event) => { event.preventDefault(); void saveDaysOff() }}>
                <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 2 }}>
                  <Typography variant="subtitle-md" render={<h3 id="sprint-time-off-heading" />}>Time off</Typography>
                  <ToggleButtonGroup
                    exclusive
                    aria-label="Time off action"
                    value={action}
                    disabled={busy || memberState.status !== 'ready'}
                    onChange={(_event, value: SprintDaysOffChange['action'] | null) => { if (value) setAction(value) }}
                  >
                    <ToggleButton value="add" render={<Button type="button" startIcon={<Icon href={svgAdd} />} />}>Add</ToggleButton>
                    <ToggleButton value="remove" render={<Button type="button" startIcon={<Icon href={svgMinus} />} />}>Remove</ToggleButton>
                  </ToggleButtonGroup>
                </Stack>
                {memberState.status === 'loading' ? (
                  <Typography variant="body-sm" color="text.secondary" role="status">Loading team members…</Typography>
                ) : memberState.status === 'error' ? (
                  <Alert severity="error" role="alert" action={<Button type="button" size="small" onClick={() => setMemberRetry((value) => value + 1)}>Retry</Button>}>
                    {memberState.message}
                  </Alert>
                ) : (
                  <>
                    <Autocomplete
                      options={recipients}
                      value={recipient}
                      clearOnBlur={false}
                      getOptionKey={(option) => option.key}
                      getOptionDisabled={(option) => option.key !== 'team' && !option.member?.id}
                      disabled={busy}
                      onChange={(_event, option) => setRecipientKey(option?.key ?? null)}
                      onInputChange={(_event, _value, reason) => { if (reason === 'input') setRecipientKey(null) }}
                      renderInput={(params) => (
                        <TextField {...params} name="recipient" label="Person or team" placeholder="Search team members" />
                      )}
                    />
                    {recipientKey === 'me' && !target ? (
                      <Alert severity="warning">Your account couldn't be matched to this team. Choose a teammate or the whole team.</Alert>
                    ) : null}
                    {additional.checking ? (
                      <Typography variant="body-sm" color="text.secondary">Checking other teams…</Typography>
                    ) : null}
                    {additional.choices.length > 0 ? (
                      <FormControl render={<fieldset />} sx={{ minWidth: 0, my: -1.5 }}>
                        <FormLabel render={<legend />} sx={visuallyHiddenSx}>Additional teams</FormLabel>
                        <FormGroup>
                          {additional.choices.map((choice, index) => (
                            <FormControlLabel
                              key={choice.team.id}
                              htmlFor={`${teamChoiceId}-${index}`}
                              label={`Also add to ${teamLabel(choice.team)}`}
                              sx={{ minBlockSize: '2.75rem', '@media (pointer: coarse)': { minBlockSize: '3rem' } }}
                              control={(
                                <Checkbox
                                  id={`${teamChoiceId}-${index}`}
                                  name="additionalTeam"
                                  value={choice.team.id}
                                  checked={additional.selected.some((entry) => entry.team.id === choice.team.id)}
                                  disabled={busy}
                                  onChange={(event) => additional.toggle(choice, event.target.checked)}
                                />
                              )}
                            />
                          ))}
                        </FormGroup>
                      </FormControl>
                    ) : null}
                    {additional.errors.map(({ team, message }) => (
                      <Alert key={team.id} severity="warning" role="status" action={(
                        <Button type="button" size="small" disabled={busy} onClick={additional.retryRosters}>Retry</Button>
                      )}>
                        Could not check membership for {teamLabel(team)}. {message}
                      </Alert>
                    ))}
                    <Stack direction="row" sx={{ alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
                      <Typography variant="body-md" sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                        <Icon href={svgCalendar} />
                        {range ? 'Date range' : formatCalendarDate(selected, { weekday: 'short', month: 'short', day: 'numeric' })}
                      </Typography>
                      <Button type="button" variant="text" color="primary" size="small" disabled={busy}
                        aria-expanded={Boolean(range)} aria-controls={range ? 'sprint-time-off-dates' : undefined}
                        onClick={() => {
                          setRange(range ? null : { startDate: selectedDate, finishDate: selectedDate })
                          setDirty(false)
                        }}>
                        {range ? `Use ${formatDateLabel(selectedDate)} only` : 'Use date range'}
                      </Button>
                    </Stack>
                    {range ? (
                      <Box id="sprint-time-off-dates">
                        <DateRangeFields range={range} disabled={busy} onChange={(next) => { setRange(next); setDirty(true) }} />
                      </Box>
                    ) : null}
                    {(range || multiTeam) && review.length > 0 ? (
                      <Stack aria-label="Sprint breakdown" component="ul" sx={{ listStyle: 'none', m: 0, p: 2, gap: 1.5, bgcolor: 'action.hover', borderRadius: 1 }}>
                        {review.map(({ segment, key, label, changes, progress }) => (
                          <Box component="li" key={key}>
                            <Stack direction="row" sx={{ gap: 1, alignItems: 'baseline', justifyContent: 'space-between' }}>
                              <Stack direction="row" sx={{ minWidth: 0, columnGap: 1, flexWrap: 'wrap', alignItems: 'baseline' }}>
                                <Typography variant="body-sm" sx={{ fontWeight: 650, textWrap: 'balance' }}>{label}</Typography>
                                {range ? (
                                  <Typography variant="body-sm" color="text.secondary">
                                    {segment.startDate === segment.finishDate ? formatDateLabel(segment.startDate)
                                      : formatSprintDateRange(segment.startDate, segment.finishDate, { short: true })}
                                  </Typography>
                                ) : null}
                              </Stack>
                              <Typography variant="body-sm" sx={{ flexShrink: 0 }}>
                                {getSegmentStatus(changes, progress)}
                              </Typography>
                            </Stack>
                          </Box>
                        ))}
                      </Stack>
                    ) : null}
                    {failed.map(({ label, key, progress }) => progress?.status === 'error' ? (
                      <Alert key={key} severity="error" role="alert">{label}: {progress.message}</Alert>
                    ) : null)}
                    {undoFeedback ? (
                      <Alert severity={undoFeedback.severity} role={undoFeedback.severity === 'error' ? 'alert' : 'status'}>{undoFeedback.message}</Alert>
                    ) : null}
                    {lastSave ? (
                      <Alert severity="success" role="status" action={<Button type="button" size="small" disabled={busy} onClick={undoLatestSave}>Undo</Button>}>
                        {lastSave.message}
                      </Alert>
                    ) : null}
                    {saved ? (
                      lastSave ? null : <Alert severity="success" role="status">{savedMessage}</Alert>
                    ) : (
                      <>
                        {renderEditStatus()}
                        <Button type="submit" variant="contained" color={action === 'remove' ? 'error' : 'primary'} disabled={!canSave}>
                          {submitLabel()}
                        </Button>
                      </>
                    )}
                  </>
                )}
              </Stack>
            </Box>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 2, py: 1, borderTop: '1px solid', borderColor: 'divider' }}>
          {visibleIterations.length > 0 ? (
            <Typography variant="caption" color="text.secondary" sx={{ mr: 'auto' }}>
              Sprint totals exclude weekends and team-wide days off. Individual time off does not reduce working days.
            </Typography>
          ) : null}
          <Button onClick={requestClose} disabled={busy}>Close</Button>
        </DialogActions>
      </Dialog>
      <Dialog open={discardPrompt} onClose={() => setDiscardPrompt(false)} aria-labelledby="sprint-calendar-discard-title">
        <DialogTitle id="sprint-calendar-discard-title">Discard unsaved days off?</DialogTitle>
        <DialogContent>
          <Typography variant="body-md">
            {failed.length ? 'Closing will discard the dates that could not be saved. Saved days will stay in Azure DevOps.'
              : 'Closing will discard your unsaved date range.'}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDiscardPrompt(false)}>Keep editing</Button>
          <Button color="error" onClick={closeCalendar}>Discard</Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
