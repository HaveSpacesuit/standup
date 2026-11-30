import { useEffect, useMemo, useRef, useState } from 'react'
import type { AdoQueryEngine, TeamIterationOption, WorkItemSummary } from '../../../ado/queryEngine'
import type { TagRule } from '../../../ado/workItemStatus'
import { workItemUrlFor } from '../../../ado/workItemPatch'
import type { TeamProfile } from '../../../appSettings'
import {
  addRememberedPath,
  classifyCloseoutError,
  createPathNamer,
  getCloseableSprints,
  getCloseoutDestinations,
  getCloseoutMoves,
  getCloseoutNudgeCandidate,
  getCurrentIteration,
  getDefaultSelection,
  getMovableRows,
  getNextIteration,
  getPreviousIteration,
  getUndoMoves,
  loadSprintCloseoutMemory,
  planCloseoutUndo,
  planSprintCloseout,
  plural,
  recordCloseoutRun,
  recordCloseoutUndo,
  removeRememberedPath,
  requeueCloseoutRows,
  runCloseoutMoves,
  saveSprintCloseoutMemory,
  startCloseoutRun,
  describeCloseoutNudge,
  type CloseoutDestination,
  type CloseoutGroup,
  type CloseoutMove,
  type CloseoutNudgeCandidate,
  type CloseoutRecord,
  type CloseoutRunRow,
  type CloseoutSelection,
  type CloseoutUndoRow,
  type SprintCloseoutMemory,
  type SprintCloseoutPlan,
  type StatesByType,
} from '../utils/sprintCloseout'
import { toErrorMessage } from './queryErrors'

export type SprintCloseoutRun = {
  mode: 'close' | 'undo'
  rows: CloseoutRunRow[]
  /** The close-out this run belongs to; retries and the rest of a stopped run join its record. */
  recordAt: string
  stopping: boolean
  running: boolean
  finishedAt?: Date
}

export type SprintCloseoutDialog = {
  mode: 'close' | 'undo'
  step: 'loading' | 'review' | 'running' | 'result'
  closing: TeamIterationOption
  /** Where unfinished work goes unless a row says otherwise. */
  targetPath: string
  destinations: CloseoutDestination[]
  plan: SprintCloseoutPlan | null
  selection: CloseoutSelection
  /** Closing with working days left needs this. */
  ackEarly: boolean
  checkedAt: Date | null
  loadError: string | null
  undoRecord: CloseoutRecord | null
  undoRows: CloseoutUndoRow[]
  undoChecked: Record<number, boolean>
  run: SprintCloseoutRun | null
  /** Escape or a click outside was tried while items were moving. */
  escapeTried: boolean
}

export type SprintCloseoutNudge = {
  sprint: TeamIterationOption
  message: string
  unfinished: number
}

/** Shown after the dialog closes on its own, as when an undo moved everything back. */
export type SprintCloseoutNotice = { id: number; message: string; detail?: string }

export type SprintCloseoutController = {
  available: boolean
  iterations: TeamIterationOption[]
  closeableSprints: TeamIterationOption[]
  nameOf: (path: string | undefined) => string
  getWorkItemUrl: (id: number) => string
  dialog: SprintCloseoutDialog | null
  running: boolean
  /** A move failed for lack of the write scope; nothing can move until the token changes. */
  noWriteAccess: boolean
  nudge: SprintCloseoutNudge | null
  /** The last close-out, while the Sprint view still offers to undo it. */
  lastCloseout: CloseoutRecord | null
  notice: SprintCloseoutNotice | null
  dismissNotice: () => void
  open: (closingPath?: string) => void
  close: () => void
  setClosing: (path: string) => void
  setTarget: (path: string) => void
  setChecked: (ids: readonly number[], checked: boolean) => void
  setDestination: (id: number, path: string | null) => void
  setAckEarly: (ack: boolean) => void
  recheck: () => void
  /** Starts moving the selected items; false when nothing started. */
  apply: () => boolean
  stop: () => void
  retryFailed: () => void
  continueRemaining: () => void
  openUndo: () => void
  setUndoChecked: (ids: readonly number[], checked: boolean) => void
  applyUndo: () => void
  dismissLastCloseout: () => void
  hideNudge: (path: string) => void
}

/** How long the Sprint view keeps offering Undo for a close-out nobody dismissed. */
const UNDO_OFFER_MS = 7 * 24 * 60 * 60 * 1000

const NO_DIALOG_SELECTION: CloseoutSelection = { checked: {}, destinations: {} }

type CloseoutState = {
  scope: { engine: AdoQueryEngine | null; teamId: string }
  dialog: SprintCloseoutDialog | null
  memory: SprintCloseoutMemory
  noWriteAccess: boolean
  notice: SprintCloseoutNotice | null
}

function initialState(scope: CloseoutState['scope'], teamId: string): CloseoutState {
  return { scope, dialog: null, memory: loadSprintCloseoutMemory(teamId), noWriteAccess: false, notice: null }
}

export function useSprintCloseout({
  engine, team, iterations, statesByType, boardWorkItemTypes, tagRules, boardItems, rolledOverItemIds, active, onFinished,
}: {
  engine: AdoQueryEngine | null
  team: TeamProfile
  iterations: TeamIterationOption[]
  statesByType: StatesByType
  /** The types the board shows; every type when empty. */
  boardWorkItemTypes: string[]
  tagRules: TagRule[]
  boardItems: WorkItemSummary[]
  /** Current-sprint items carried over from the sprint before. */
  rolledOverItemIds: Record<number, boolean>
  /** The Development page is showing, so the nudge may check the sprint before. */
  active: boolean
  /** Reloads the board once a run finishes; the moves themselves skip the per-item reloads. */
  onFinished: () => void
}): SprintCloseoutController {
  const scope = useMemo(() => ({ engine, teamId: team.id }), [engine, team.id])
  const activeScope = useRef(scope)
  activeScope.current = scope
  const [state, setState] = useState(() => initialState(scope, team.id))
  if (state.scope !== scope && !state.dialog?.run?.running) {
    setState(initialState(scope, team.id))
  }
  const { dialog, memory, noWriteAccess, notice } = state
  const dialogRef = useRef(dialog)
  dialogRef.current = dialog
  const memoryRef = useRef(memory)
  memoryRef.current = memory
  const stopRequested = useRef(false)
  const runPending = useRef(false)
  const loadAbort = useRef<AbortController | null>(null)
  const loadToken = useRef(0)

  const nameOf = useMemo(() => createPathNamer(iterations, team.iterationPath), [iterations, team.iterationPath])
  const closeableSprints = useMemo(() => getCloseableSprints(iterations), [iterations])
  const available = Boolean(engine && team.id && closeableSprints.length > 0)

  const setDialog = (update: (current: SprintCloseoutDialog) => SprintCloseoutDialog) => {
    setState((previous) => (previous.dialog ? { ...previous, dialog: update(previous.dialog) } : previous))
  }
  const saveMemory = (next: SprintCloseoutMemory) => {
    const saved = saveSprintCloseoutMemory(team.id, next)
    memoryRef.current = saved
    setState((previous) => ({ ...previous, memory: saved }))
  }

  const plan = (closing: TeamIterationOption, next: TeamIterationOption | null, candidates: Awaited<ReturnType<AdoQueryEngine['getSprintCloseoutCandidates']>>) => {
    const current = getCurrentIteration(iterations)
    const previous = current ? getPreviousIteration(iterations, current) : null
    const closingCurrent = current?.path.toLowerCase() === closing.path.toLowerCase()
    return planSprintCloseout({
      closing,
      next,
      candidates,
      statesByType,
      boardWorkItemTypes,
      tagRules,
      boardItems,
      rolledOver: closingCurrent && previous ? { ids: rolledOverItemIds, fromName: previous.name } : undefined,
    })
  }

  const load = (closing: TeamIterationOption, keepSelection: boolean) => {
    if (!engine) return
    loadAbort.current?.abort()
    const controller = new AbortController()
    loadAbort.current = controller
    const token = ++loadToken.current
    const next = getNextIteration(iterations, closing)
    setDialog((current) => ({ ...current, step: 'loading', loadError: null }))
    engine.getSprintCloseoutCandidates(team, closing.path, next?.path ?? null, controller.signal)
      .then((candidates) => {
        if (token !== loadToken.current || activeScope.current !== scope) return
        const result = plan(closing, next, candidates)
        setDialog((current) => ({
          ...current,
          step: 'review',
          plan: result,
          selection: getDefaultSelection(result, keepSelection ? current.selection : undefined),
          checkedAt: new Date(),
          loadError: null,
        }))
      })
      .catch((error: unknown) => {
        if (token !== loadToken.current || controller.signal.aborted || activeScope.current !== scope) return
        setDialog((current) => ({
          ...current,
          step: 'review',
          plan: null,
          loadError: toErrorMessage(error, 'The sprint could not be read from Azure DevOps.'),
        }))
      })
  }

  const newDialog = (closing: TeamIterationOption): SprintCloseoutDialog => {
    const destinations = getCloseoutDestinations(iterations, closing, team.iterationPath)
    return {
      mode: 'close',
      step: 'loading',
      closing,
      targetPath: destinations[0]?.path ?? '',
      destinations,
      plan: null,
      selection: NO_DIALOG_SELECTION,
      ackEarly: false,
      checkedAt: null,
      loadError: null,
      undoRecord: null,
      undoRows: [],
      undoChecked: {},
      run: null,
      escapeTried: false,
    }
  }

  // ─── Nudge ───────────────────────────────────────────────────────────────

  const candidate: CloseoutNudgeCandidate | null = useMemo(
    () => (available ? getCloseoutNudgeCandidate(iterations, memory) : null),
    [available, iterations, memory],
  )
  const previousKey = candidate?.kind === 'ended' && active ? `${team.id}|${candidate.sprint.path}` : ''
  const [previousCheck, setPreviousCheck] = useState<{ key: string; unfinished: number } | null>(null)
  useEffect(() => {
    if (!previousKey || !engine || !candidate) return
    const controller = new AbortController()
    engine.getSprintCloseoutCandidates(team, candidate.sprint.path, null, controller.signal)
      .then((candidates) => {
        const result = plan(candidate.sprint, null, candidates)
        setPreviousCheck({ key: previousKey, unfinished: result.carry.length + result.hidden.length })
      })
      .catch(() => {
        // Only a reminder; without the check it stays hidden.
      })
    return () => controller.abort()
    // The check runs once per sprint; the board's data changing does not repeat it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previousKey, engine])

  const nudge = useMemo((): SprintCloseoutNudge | null => {
    if (!candidate || dialog) return null
    const unfinished = candidate.kind === 'ending'
      ? boardItems.filter((item) => item.kind !== 'pull-request' && item.status !== 'Done'
        && item.iterationPath?.trim().toLowerCase() === candidate.sprint.path.trim().toLowerCase()).length
      : previousCheck?.key === previousKey ? previousCheck.unfinished : 0
    return unfinished > 0 ? { sprint: candidate.sprint, message: describeCloseoutNudge(candidate), unfinished } : null
  }, [candidate, dialog, boardItems, previousCheck, previousKey])

  const lastCloseout = memory.last && !memory.last.dismissed && Date.now() - Date.parse(memory.last.at) < UNDO_OFFER_MS ? memory.last : null

  // ─── Runs ────────────────────────────────────────────────────────────────

  const execute = async (rows: CloseoutRunRow[], mode: 'close' | 'undo', recordAt: string, closing: TeamIterationOption) => {
    if (!engine || runPending.current) return
    runPending.current = true
    stopRequested.current = false
    setDialog((current) => ({
      ...current,
      step: 'running',
      escapeTried: false,
      run: { mode, rows, recordAt, stopping: false, running: true },
    }))
    const since = mode === 'undo' ? 'the close-out' : 'the review'
    let final = rows
    let writeDenied = false
    try {
      final = await runCloseoutMoves(rows, async (row) => {
        await engine.updateWorkItem(team, row.id, { iterationPath: row.to }, { iterationPath: row.from }, {
          preconditions: row.stateIn ? { stateIn: row.stateIn } : undefined,
          bulk: true,
        })
      }, {
        onChange: (next) => setDialog((current) => (current.run ? { ...current, run: { ...current.run, rows: next } } : current)),
        shouldStop: () => stopRequested.current,
        classify: (error, row) => {
          const outcome = classifyCloseoutError(error, row, nameOf, { since })
          if (outcome.stopRun) writeDenied = true
          return outcome
        },
      })
    } finally {
      runPending.current = false
      const saved = memoryRef.current
      const undoneAll = mode === 'undo' && final.every((row) => row.status === 'moved')
      if (mode === 'close') {
        const last = recordCloseoutRun(saved.last, closing, recordAt, final)
        const moved = final.some((row) => row.status === 'moved')
        saveMemory({
          ...saved,
          closedPaths: moved ? addRememberedPath(saved.closedPaths, closing.path) : saved.closedPaths,
          last,
        })
      } else if (saved.last && saved.last.at === recordAt) {
        // Items changed since the close-out are someone else's now, so the record lets them go.
        const changed = new Set((dialogRef.current?.undoRows ?? []).filter((row) => row.changed).map((row) => row.move.id))
        const remaining = recordCloseoutUndo(saved.last, final)
        const kept = remaining?.moves.filter((move) => !changed.has(move.id)) ?? []
        const last = remaining && kept.length ? { ...remaining, moves: kept } : null
        saveMemory({
          ...saved,
          closedPaths: last ? saved.closedPaths : removeRememberedPath(saved.closedPaths, closing.path),
          last,
        })
      }
      if (undoneAll) {
        const left = dialogRef.current?.undoRows.filter((row) => row.changed).length ?? 0
        const at = formatClock(recordAt)
        dialogRef.current = null
        setState((previous) => ({
          ...previous,
          dialog: null,
          noWriteAccess: previous.noWriteAccess || writeDenied,
          notice: {
            id: Date.now(),
            message: `Moved ${plural(final.length, 'item')} back to where ${final.length === 1 ? 'it was' : 'they were'} before ${at}.`,
            detail: left ? `${plural(left, 'item')} changed since the close-out, so ${left === 1 ? 'it was' : 'they were'} left alone.` : undefined,
          },
        }))
      } else {
        setState((previous) => ({
          ...previous,
          noWriteAccess: previous.noWriteAccess || writeDenied,
          dialog: previous.dialog
            ? {
                ...previous.dialog,
                step: 'result',
                run: previous.dialog.run
                  ? { ...previous.dialog.run, rows: final, running: false, stopping: false, finishedAt: new Date() }
                  : previous.dialog.run,
              }
            : previous.dialog,
        }))
      }
      onFinished()
    }
  }

  const findSprint = (path: string) => iterations.find((iteration) => iteration.path.toLowerCase() === path.toLowerCase())

  return {
    available,
    iterations,
    closeableSprints,
    nameOf,
    getWorkItemUrl: (id) => workItemUrlFor(team, id),
    dialog,
    running: Boolean(dialog?.run?.running),
    noWriteAccess,
    nudge,
    lastCloseout,
    notice,
    dismissNotice: () => setState((previous) => (previous.notice ? { ...previous, notice: null } : previous)),
    open: (closingPath) => {
      if (!available || dialogRef.current) return
      const fallback = nudge?.sprint ?? getCurrentIteration(iterations) ?? closeableSprints[0]
      const closing = (closingPath ? findSprint(closingPath) : undefined) ?? fallback
      if (!closing) return
      const next = newDialog(closing)
      dialogRef.current = next
      setState((previous) => ({ ...previous, dialog: next }))
      load(closing, false)
    },
    close: () => {
      if (dialogRef.current?.run?.running) {
        setDialog((current) => ({ ...current, escapeTried: true }))
        return
      }
      loadAbort.current?.abort()
      loadToken.current += 1
      dialogRef.current = null
      setState((previous) => ({ ...previous, dialog: null }))
    },
    setClosing: (path) => {
      const closing = findSprint(path)
      if (!closing || dialogRef.current?.step === 'running') return
      const next = newDialog(closing)
      dialogRef.current = next
      setState((previous) => ({ ...previous, dialog: next }))
      load(closing, false)
    },
    setTarget: (path) => setDialog((current) => (current.step === 'review' ? { ...current, targetPath: path } : current)),
    setChecked: (ids, checked) => setDialog((current) => ({
      ...current,
      selection: { ...current.selection, checked: { ...current.selection.checked, ...Object.fromEntries(ids.map((id) => [id, checked])) } },
    })),
    setDestination: (id, path) => setDialog((current) => {
      const destinations = { ...current.selection.destinations }
      if (path) destinations[id] = path
      else delete destinations[id]
      return { ...current, selection: { checked: { ...current.selection.checked, [id]: true }, destinations } }
    }),
    setAckEarly: (ack) => setDialog((current) => ({ ...current, ackEarly: ack })),
    recheck: () => {
      const current = dialogRef.current
      if (!current || current.step !== 'review' || current.mode !== 'close') return
      load(current.closing, true)
    },
    apply: () => {
      const current = dialogRef.current
      if (noWriteAccess || !current || current.mode !== 'close' || current.step !== 'review' || !current.plan || !current.targetPath) return false
      const moves: CloseoutMove[] = getCloseoutMoves(current.plan, current.selection, current.targetPath)
      if (moves.length === 0) return false
      void execute(startCloseoutRun(moves), 'close', new Date().toISOString(), current.closing)
      return true
    },
    stop: () => {
      if (!runPending.current) return
      stopRequested.current = true
      setDialog((current) => (current.run ? { ...current, run: { ...current.run, stopping: true } } : current))
    },
    retryFailed: () => {
      const current = dialogRef.current
      if (!current?.run || current.run.running) return
      void execute(requeueCloseoutRows(current.run.rows, 'failed'), current.run.mode, current.run.recordAt, current.closing)
    },
    continueRemaining: () => {
      const current = dialogRef.current
      if (!current?.run || current.run.running) return
      void execute(requeueCloseoutRows(current.run.rows, 'notstarted'), current.run.mode, current.run.recordAt, current.closing)
    },
    openUndo: () => {
      const record = memoryRef.current.last
      if (!engine || !record || dialogRef.current?.run?.running) return
      const closing = findSprint(record.closingPath) ?? { name: record.closingName, path: record.closingPath, timeFrame: 'past' as const }
      const undoDialog: SprintCloseoutDialog = { ...newDialog(closing), mode: 'undo', undoRecord: record }
      dialogRef.current = undoDialog
      setState((previous) => ({ ...previous, dialog: undoDialog }))
      loadAbort.current?.abort()
      const controller = new AbortController()
      loadAbort.current = controller
      const token = ++loadToken.current
      engine.getSprintCloseoutItems(team, record.moves.map((move) => move.id), controller.signal)
        .then((items) => {
          if (token !== loadToken.current || activeScope.current !== scope) return
          const rows = planCloseoutUndo(record, items)
          setDialog((current) => ({
            ...current,
            step: 'review',
            undoRows: rows,
            undoChecked: Object.fromEntries(rows.map((row) => [row.move.id, !row.changed])),
            checkedAt: new Date(),
          }))
        })
        .catch((error: unknown) => {
          if (token !== loadToken.current || controller.signal.aborted || activeScope.current !== scope) return
          setDialog((current) => ({ ...current, step: 'review', loadError: toErrorMessage(error, 'The moved items could not be read from Azure DevOps.') }))
        })
    },
    setUndoChecked: (ids, checked) => setDialog((current) => ({
      ...current,
      undoChecked: { ...current.undoChecked, ...Object.fromEntries(ids.map((id) => [id, checked])) },
    })),
    applyUndo: () => {
      const current = dialogRef.current
      if (noWriteAccess || !current || current.mode !== 'undo' || current.step !== 'review' || !current.undoRecord) return
      const moves = getUndoMoves(current.undoRows, current.undoChecked)
      if (moves.length === 0) return
      void execute(startCloseoutRun(moves), 'undo', current.undoRecord.at, current.closing)
    },
    dismissLastCloseout: () => {
      const saved = memoryRef.current
      if (saved.last) saveMemory({ ...saved, last: { ...saved.last, dismissed: true } })
    },
    hideNudge: (path) => {
      const saved = memoryRef.current
      saveMemory({ ...saved, hiddenNudgePaths: addRememberedPath(saved.hiddenNudgePaths, path) })
    },
  }
}

export function getCloseoutGroupIds(plan: SprintCloseoutPlan, group: CloseoutGroup): number[] {
  return getMovableRows(plan).filter((row) => row.group === group).map((row) => row.item.id)
}

const CLOCK = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

/** "4:12 PM" for an ISO timestamp. */
export function formatClock(iso: string | Date): string {
  const date = typeof iso === 'string' ? new Date(iso) : iso
  return Number.isNaN(date.getTime()) ? '' : CLOCK.format(date)
}
