import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, Tab, Tabs, TextField, Typography } from '@mui/material'
import type { SxProps, Theme } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgCheckmark from '@stratakit/icons/checkmark.svg'
import svgCopy from '@stratakit/icons/copy.svg'
import svgEdit from '@stratakit/icons/edit.svg'
import svgInspection from '@stratakit/icons/inspection.svg'
import type { AdoQueryEngine } from '../../../ado/queryEngine'
import type { TeamProfile } from '../../../appSettings'
import { useCompletedPullRequests } from '../hooks/useCompletedPullRequests'
import { formatStandupNotes, getStandupNotes, getStandupWindowStart, type StandupHeading, type StandupNotesInput } from '../utils/standupNotes'
import { countSectionEntries, FOCUS_RING, getSectionTone, ON_SOLID_TEXT_COLOR, toneScopeSx } from './standupNotesDisplay'
import { StandupNotesScan } from './StandupNotesScan'

type StandupNotesDialogProps = Omit<StandupNotesInput, 'now' | 'completedPullRequests'> & {
  queryEngine: AdoQueryEngine | null
  team: Pick<TeamProfile, 'orgName' | 'projectName'> | undefined
  /** The viewer's Azure DevOps identity ID, which finds the pull requests they completed. */
  userId: string | undefined
  onClose: () => void
}

type DialogTab = 'scan' | 'text'

type CopyResult = { outcome: 'copied' | 'failed'; count: number }

const COPY_MESSAGES = {
  copied: 'Copied standup notes',
  failed: 'The browser blocked the copy. Select the text and copy it instead.',
} as const

const COPIED_FEEDBACK_MS = 3000
const LINE_COLOR = 'var(--stratakit-color-border-neutral-muted)'

const headerPaddingSx: SxProps<Theme> = { px: '20px' }

const jumpSx: SxProps<Theme> = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '6px',
  height: 28,
  px: '11px',
  border: '1px solid var(--tone-line)',
  borderRadius: '14px',
  bgcolor: 'var(--tone-wash)',
  color: 'var(--tone)',
  fontSize: 12.5,
  fontWeight: 650,
  '& b': { fontVariantNumeric: 'tabular-nums' },
  '&:hover': { borderColor: 'var(--tone)' },
  '&:focus-visible': { outline: FOCUS_RING, outlineOffset: 2 },
  '&[data-tone="critical"]:not([data-zero])': { borderColor: 'transparent', bgcolor: 'var(--tone-solid)', color: ON_SOLID_TEXT_COLOR },
  '&[data-zero]': { borderColor: LINE_COLOR, bgcolor: 'transparent', color: 'text.secondary' },
}

const badgeSx: SxProps<Theme> = {
  px: '7px',
  borderRadius: '9px',
  bgcolor: 'var(--stratakit-color-bg-accent-muted)',
  color: 'var(--stratakit-color-text-accent-base)',
  fontSize: 11,
  fontWeight: 700,
}

/**
 * The viewer's standup update, drafted from their assignments. The Scan tab shows it grouped the way it is spoken, and
 * the Text tab is what Copy sends: the generated draft, minus any lines left out, until the viewer edits it. The draft
 * follows the data, such as item histories arriving after the dialog opens, until then.
 */
export function StandupNotesDialog({ rows, detailsByItemId, viewer, members, currentIterationName, pullRequestsByItemId, queryEngine, team, userId, onClose }: StandupNotesDialogProps) {
  const titleId = useId()
  const tabsId = useId()
  // Fixed when the dialog opens, so "yesterday" doesn't move while the notes are being edited.
  const [now] = useState(() => Date.now())
  const completed = useCompletedPullRequests({ queryEngine, team, userId, since: getStandupWindowStart(now).getTime() })
  const notes = useMemo(
    () => getStandupNotes({ rows, detailsByItemId, viewer, members, currentIterationName, now, pullRequestsByItemId, completedPullRequests: completed.pullRequests }),
    [rows, detailsByItemId, viewer, members, currentIterationName, now, pullRequestsByItemId, completed.pullRequests],
  )
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(() => new Set())
  const draft = useMemo(() => formatStandupNotes(notes, leftOut), [notes, leftOut])
  const [edited, setEdited] = useState<string | null>(null)
  const [tab, setTab] = useState<DialogTab>('scan')
  const [copyResult, setCopyResult] = useState<CopyResult | null>(null)
  const copyCount = useRef(0)
  const contentRef = useRef<HTMLDivElement>(null)
  const textRef = useRef<HTMLTextAreaElement>(null)
  const text = edited ?? draft
  const isEdited = edited !== null

  useEffect(() => {
    if (copyResult?.outcome !== 'copied') return
    const timer = window.setTimeout(() => setCopyResult(null), COPIED_FEEDBACK_MS)
    return () => window.clearTimeout(timer)
  }, [copyResult])

  // When the browser blocks the copy, the text is selected so it can be copied by hand.
  useEffect(() => {
    if (tab !== 'text' || copyResult?.outcome !== 'failed') return
    textRef.current?.focus()
    textRef.current?.select()
  }, [tab, copyResult])

  const reportCopy = (outcome: CopyResult['outcome']) => {
    copyCount.current += 1
    setCopyResult({ outcome, count: copyCount.current })
  }

  const showTab = (next: DialogTab) => {
    setTab(next)
    contentRef.current?.scrollTo({ top: 0, behavior: 'instant' })
  }

  const copyNotes = async () => {
    try {
      await navigator.clipboard.writeText(text)
      reportCopy('copied')
    } catch {
      reportCopy('failed')
      showTab('text')
    }
  }

  const toggleLeftOut = (key: string) => {
    setLeftOut((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  }

  const resetToDraft = () => {
    setEdited(null)
    setCopyResult(null)
  }

  const jumpTo = (heading: StandupHeading) => {
    const section = contentRef.current?.querySelector<HTMLElement>(`[data-section="${heading}"]`)
    if (!section) return
    section.scrollIntoView({ block: 'start' })
    section.querySelector<HTMLElement>('[data-section-heading]')?.focus({ preventScroll: true })
  }

  // A repeated message gets a no-break space, which screen readers need to announce it again.
  const status = copyResult ? `${COPY_MESSAGES[copyResult.outcome]}${copyResult.count % 2 === 0 ? '\u00A0' : ''}` : null
  const panelId = (name: DialogTab) => `${tabsId}-panel-${name}`
  const tabId = (name: DialogTab) => `${tabsId}-tab-${name}`

  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" aria-labelledby={titleId} slotProps={{ paper: { sx: toneScopeSx } }}>
      <DialogTitle id={titleId} sx={{ ...headerPaddingSx, pb: '2px' }}>Standup notes</DialogTitle>
      <Box sx={{ ...headerPaddingSx, pb: '8px' }}>
        <Typography variant="body-sm" color="text.secondary">
          Drafted from your assignments and what changed since {notes.since}. Check it here, then copy it into your standup thread.
        </Typography>
        {completed.failed ? (
          <Typography role="status" variant="body-sm" color="error" sx={{ mt: 0.5 }}>
            Couldn&apos;t read the pull requests you completed, so they aren&apos;t listed.
          </Typography>
        ) : null}
      </Box>
      <Box sx={{ ...headerPaddingSx, display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', columnGap: 2, borderBottom: `1px solid ${LINE_COLOR}` }}>
        <Tabs
          value={tab}
          onChange={(_event, value: DialogTab) => {
            showTab(value)
            setCopyResult(null)
          }}
          aria-label="Standup notes view"
        >
          <Tab value="scan" id={tabId('scan')} aria-controls={panelId('scan')} icon={<Icon href={svgInspection} />} iconPosition="start" label="Scan" />
          <Tab
            value="text"
            id={tabId('text')}
            aria-controls={panelId('text')}
            icon={<Icon href={svgEdit} />}
            iconPosition="start"
            label={<Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>Text{isEdited ? <Box component="span" sx={badgeSx}>Edited</Box> : null}</Box>}
          />
        </Tabs>
        {tab === 'scan' ? (
          <Box component="nav" aria-label="Jump to a section" sx={{ display: 'flex', flexWrap: 'wrap', gap: '6px', pb: 1 }}>
            {notes.sections.map((section) => {
              const count = countSectionEntries(section, leftOut)
              return (
                <ButtonBase
                  nativeButton
                  key={section.heading}
                  data-tone={getSectionTone(section, leftOut)}
                  data-zero={count === 0 || undefined}
                  onClick={() => jumpTo(section.heading)}
                  sx={jumpSx}
                >
                  {section.heading} <b>{count}</b>
                </ButtonBase>
              )
            })}
          </Box>
        ) : null}
      </Box>
      <DialogContent
        ref={contentRef}
        sx={{
          p: 0,
          minHeight: 360,
          overscrollBehavior: 'contain',
          '@media (prefers-reduced-motion: no-preference)': { scrollBehavior: 'smooth' },
        }}
      >
        {tab === 'scan' ? (
          <Box role="tabpanel" id={panelId('scan')} aria-labelledby={tabId('scan')}>
            {isEdited ? (
              <Box
                data-tone="info"
                sx={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '8px 12px',
                  mx: '20px',
                  mt: '14px',
                  px: '12px',
                  py: '8px',
                  border: '1px solid var(--tone-line)',
                  borderRadius: '8px',
                  bgcolor: 'var(--tone-wash)',
                }}
              >
                <Typography variant="body-sm">You edited the text, so Copy sends your version. This view still shows the generated draft.</Typography>
                <Button size="small" onClick={resetToDraft} sx={{ ml: 'auto' }}>Reset to draft</Button>
              </Box>
            ) : null}
            <StandupNotesScan notes={notes} leftOut={leftOut} canLeaveOut={!isEdited} onToggleLeftOut={toggleLeftOut} />
          </Box>
        ) : (
          <Box role="tabpanel" id={panelId('text')} aria-labelledby={tabId('text')} sx={{ display: 'grid', gap: 1.25, px: '20px', pt: 2, pb: 2.5 }}>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 30 }}>
              <Typography variant="body-sm" color="text.secondary">Edit freely. Copy sends exactly this text.</Typography>
              {isEdited ? <Button size="small" onClick={resetToDraft} sx={{ ml: 'auto' }}>Reset to draft</Button> : null}
            </Box>
            <TextField
              multiline
              fullWidth
              minRows={18}
              value={text}
              inputRef={textRef}
              onChange={(event) => {
                // Typing back to the draft hands control back to it, so the draft follows the data again.
                setEdited(event.target.value === draft ? null : event.target.value)
                setCopyResult(null)
              }}
              slotProps={{ htmlInput: { 'aria-label': 'Standup notes text', spellCheck: true } }}
            />
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ ...headerPaddingSx, py: '12px', borderTop: `1px solid ${LINE_COLOR}` }}>
        <Typography
          role="status"
          variant="body-sm"
          color={copyResult?.outcome === 'failed' ? 'error' : 'text.secondary'}
          sx={{ mr: 'auto' }}
        >
          {status ?? <span aria-hidden="true">{isEdited ? 'Copy sends your edited text.' : 'Copy sends the text on the Text tab.'}</span>}
        </Typography>
        <Button onClick={onClose}>Close</Button>
        <Button
          variant="contained"
          autoFocus
          startIcon={<Icon href={copyResult?.outcome === 'copied' ? svgCheckmark : svgCopy} />}
          onClick={() => void copyNotes()}
        >
          Copy
        </Button>
      </DialogActions>
    </Dialog>
  )
}
