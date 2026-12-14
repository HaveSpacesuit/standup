import { useId } from 'react'
import type { ReactNode } from 'react'
import { Box, ButtonBase, Typography } from '@mui/material'
import type { SxProps, Theme } from '@mui/material'
import { Icon } from '@stratakit/mui'
import svgCheckmark from '@stratakit/icons/checkmark.svg'
import svgClock from '@stratakit/icons/clock.svg'
import svgDismiss from '@stratakit/icons/dismiss.svg'
import svgEdit from '@stratakit/icons/edit.svg'
import svgGitBranch from '@stratakit/icons/git-branch.svg'
import svgGitMerge from '@stratakit/icons/git-merge.svg'
import svgHistory from '@stratakit/icons/history.svg'
import svgInspection from '@stratakit/icons/inspection.svg'
import svgLock from '@stratakit/icons/lock.svg'
import svgPlay from '@stratakit/icons/play.svg'
import svgSend from '@stratakit/icons/send.svg'
import svgUndo from '@stratakit/icons/undo.svg'
import svgUsers from '@stratakit/icons/users.svg'
import svgWarning from '@stratakit/icons/warning.svg'
import {
  PULL_REQUEST_VERBS,
  type StandupChip,
  type StandupEntry,
  type StandupGroup,
  type StandupGroupKey,
  type StandupHeading,
  type StandupNotes,
  type StandupNotesSection,
} from '../utils/standupNotes'
import { TERTIARY_TEXT_COLOR, visuallyHiddenSx } from './developmentCardDisplay'
import {
  countGroupEntries,
  FOCUS_RING,
  getSectionLead,
  getSectionTone,
  ON_SOLID_TEXT_COLOR,
  type StandupTone,
} from './standupNotesDisplay'
import { WorkItemTypeIcon } from './WorkItemCardParts'

const SECTION_ICONS: Record<StandupHeading, string> = {
  Yesterday: svgHistory,
  Today: svgPlay,
  'Waiting on': svgClock,
  Blockers: svgLock,
}

const GROUP_ICONS: Record<Exclude<StandupGroupKey, 'person'>, string> = {
  completed: svgCheckmark,
  published: svgSend,
  pushed: svgGitBranch,
  other: svgEdit,
  fix: svgWarning,
  wrap: svgGitMerge,
  start: svgPlay,
  reviewers: svgUsers,
  pipeline: svgInspection,
  unowned: svgClock,
  blocked: svgLock,
}

const LINE_COLOR = 'var(--stratakit-color-border-neutral-muted)'
const NARROW = '@container standup-scan (max-width: 680px)'

const scanSx: SxProps<Theme> = {
  containerType: 'inline-size',
  containerName: 'standup-scan',
}

const sectionSx: SxProps<Theme> = {
  px: '20px',
  pt: '18px',
  pb: '8px',
  '&:not(:first-of-type)': { borderTop: `1px solid ${LINE_COLOR}` },
  '&[data-empty]': { pb: '16px' },
  [NARROW]: { px: '14px' },
}

const sectionHeadSx: SxProps<Theme> = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: '10px',
  rowGap: '4px',
  mb: '6px',
}

const tileSx: SxProps<Theme> = {
  display: 'grid',
  placeItems: 'center',
  width: 30,
  height: 30,
  border: '1px solid var(--tone-line)',
  borderRadius: '8px',
  bgcolor: 'var(--tone-wash)',
  color: 'var(--tone)',
}

const headingSx: SxProps<Theme> = {
  m: 0,
  fontWeight: 700,
  '&:focus': { outline: 'none' },
}

const groupSx: SxProps<Theme> = {
  display: 'grid',
  gridTemplateColumns: '152px minmax(0, 1fr)',
  columnGap: '16px',
  py: '14px',
  '& + &': { borderTop: `1px dashed ${LINE_COLOR}` },
  [NARROW]: { gridTemplateColumns: 'minmax(0, 1fr)' },
}

const groupLabelSx: SxProps<Theme> = {
  display: 'flex',
  alignItems: 'center',
  alignSelf: 'start',
  gap: '7px',
  minHeight: 24,
  m: 0,
  color: 'var(--tone)',
  fontWeight: 700,
  [NARROW]: { mb: '8px' },
}

const countSx: SxProps<Theme> = {
  color: 'text.secondary',
  fontWeight: 500,
  fontVariantNumeric: 'tabular-nums',
}

const avatarSx: SxProps<Theme> = {
  display: 'grid',
  placeItems: 'center',
  width: 22,
  height: 22,
  border: '1px solid var(--tone-line)',
  borderRadius: '50%',
  bgcolor: 'var(--tone-wash)',
  fontSize: 11,
  fontWeight: 700,
}

const rowsSx: SxProps<Theme> = {
  display: 'grid',
  listStyle: 'none',
  m: 0,
  p: 0,
}

const rowSx: SxProps<Theme> = {
  position: 'relative',
  display: 'grid',
  gridTemplateColumns: '104px minmax(0, 1fr) auto',
  columnGap: '12px',
  alignItems: 'start',
  py: '8px',
  '&:first-of-type': { pt: 0 },
  '&:last-of-type': { pb: 0 },
  '&:not(:first-of-type)': { borderTop: '1px solid var(--stratakit-color-border-neutral-muted)' },
  '&[data-left-out] [data-main]': { opacity: 0.55 },
  '&[data-left-out] [data-title]': { textDecoration: 'line-through', textDecorationColor: TERTIARY_TEXT_COLOR },
  // Where there is no hover, the button stays visible rather than depending on it.
  '@media (hover: hover)': {
    '& [data-leave-out]': { opacity: 0, transition: 'opacity .15s' },
    '&:hover [data-leave-out], &:focus-within [data-leave-out], &[data-left-out] [data-leave-out]': { opacity: 1 },
  },
  '@media (prefers-reduced-motion: reduce)': { '& [data-leave-out]': { transition: 'none' } },
  [NARROW]: {
    gridTemplateColumns: 'minmax(0, 1fr) auto',
    '& > [data-tag]': { gridColumn: 1, mb: '5px' },
    '& > [data-main]': { gridColumn: 1 },
    '& > [data-leave-out]': { gridColumn: 2, gridRow: 1 },
  },
}

const tagSx: SxProps<Theme> = {
  display: 'inline-flex',
  alignItems: 'center',
  justifySelf: 'start',
  height: 24,
  pl: '6px',
  pr: '8px',
  border: `1px solid ${LINE_COLOR}`,
  borderRadius: '4px',
  bgcolor: 'var(--stratakit-color-bg-page-depth)',
  fontSize: 12,
  fontWeight: 650,
  fontVariantNumeric: 'tabular-nums',
  whiteSpace: 'nowrap',
  '&[data-none]': { px: '8px', borderStyle: 'dashed', bgcolor: 'transparent', color: 'text.secondary', fontWeight: 400 },
}

const titleSx: SxProps<Theme> = {
  pt: '2px',
  fontWeight: 600,
  lineHeight: '20px',
  textWrap: 'pretty',
  overflowWrap: 'anywhere',
}

const chipsSx: SxProps<Theme> = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '6px',
  mt: '5px',
  '&:empty': { display: 'none' },
}

const chipSx: SxProps<Theme> = {
  display: 'inline-flex',
  alignItems: 'center',
  gap: '5px',
  minHeight: 22,
  pl: '7px',
  pr: '9px',
  border: '1px solid var(--tone-line)',
  borderRadius: '11px',
  bgcolor: 'var(--tone-wash)',
  color: 'var(--tone)',
  fontSize: 12,
  lineHeight: 1,
  whiteSpace: 'nowrap',
  '& b': { fontWeight: 700, fontVariantNumeric: 'tabular-nums' },
  '&[data-solid]': { borderColor: 'transparent', bgcolor: 'var(--tone-solid)', color: ON_SOLID_TEXT_COLOR, fontWeight: 650 },
}

const leaveOutSx: SxProps<Theme> = {
  display: 'inline-flex',
  alignItems: 'center',
  alignSelf: 'start',
  gap: '5px',
  height: 24,
  px: '7px',
  border: '1px solid transparent',
  borderRadius: '5px',
  color: 'text.secondary',
  fontSize: 12,
  '& [data-label]': { display: 'none' },
  '&:hover, &:focus-visible': {
    borderColor: LINE_COLOR,
    bgcolor: 'var(--stratakit-color-bg-page-depth)',
    color: 'text.primary',
    '& [data-label]': { display: 'inline' },
  },
  '&:focus-visible': { outline: FOCUS_RING, outlineOffset: 2 },
  '&[data-left-out] [data-label]': { display: 'inline' },
}

function ToneChip({ tone, solid, icon, children }: { tone: StandupTone; solid?: boolean; icon?: string; children: ReactNode }) {
  return (
    <Box component="span" data-tone={tone} data-solid={solid || undefined} sx={chipSx}>
      {icon ? <Icon href={icon} /> : null}
      {children}
    </Box>
  )
}

function ChipView({ chip, solid }: { chip: StandupChip; solid: boolean }) {
  switch (chip.kind) {
    case 'pr':
      return (
        <ToneChip tone={chip.event === 'completed' ? 'positive' : 'info'} icon={svgGitMerge}>
          <span>{PULL_REQUEST_VERBS[chip.event]} PR <b>{chip.pullRequestId}</b></span>
        </ToneChip>
      )
    case 'ref':
      return <ToneChip tone="neutral" icon={svgGitMerge}><span>PR <b>{chip.pullRequestId}</b></span></ToneChip>
    case 'state':
      return (
        <ToneChip tone="neutral">
          <Box component="span" sx={visuallyHiddenSx}>Moved to </Box>
          <span aria-hidden="true">→</span> {chip.state}{chip.by ? ` by ${chip.by}` : ''}
        </ToneChip>
      )
    case 'note':
      return <ToneChip tone="neutral">{chip.text}{chip.by ? ` by ${chip.by}` : ''}</ToneChip>
    case 'step':
      return <ToneChip tone={chip.tone} solid={solid && (chip.tone === 'critical' || chip.tone === 'attention')}>{chip.text}</ToneChip>
    case 'blocked':
      return <ToneChip tone="critical" icon={svgLock}>{chip.text}</ToneChip>
  }
}

function WorkItemTag({ entry }: { entry: StandupEntry }) {
  if (entry.id === null) return <Box component="span" data-tag data-none sx={tagSx}>No work item</Box>
  return (
    <Box component="span" data-tag sx={tagSx}>
      <WorkItemTypeIcon item={{ workItemIconUrl: entry.workItemIconUrl, workItemType: entry.workItemType }} />
      {entry.id}
    </Box>
  )
}

function EntryRow({ entry, solid, leftOut, canLeaveOut, onToggleLeftOut }: {
  entry: StandupEntry
  solid: boolean
  leftOut: boolean
  canLeaveOut: boolean
  onToggleLeftOut: (key: string) => void
}) {
  const subject = entry.id === null ? `“${entry.title}”` : `item ${entry.id}`
  return (
    <Box component="li" data-left-out={leftOut || undefined} sx={rowSx}>
      <WorkItemTag entry={entry} />
      <Box data-main>
        <Typography variant="body-md" render={<div />} data-title sx={titleSx}>{entry.title}</Typography>
        <Box sx={chipsSx}>
          {entry.parts.flat().map((chip, index) => <ChipView key={index} chip={chip} solid={solid} />)}
        </Box>
      </Box>
      {canLeaveOut ? (
        <ButtonBase
          nativeButton
          data-leave-out
          data-left-out={leftOut || undefined}
          aria-label={leftOut ? `Left out of the copied text. Undo for ${subject}` : `Leave out ${subject} from the copied text`}
          onClick={() => onToggleLeftOut(entry.key)}
          sx={leaveOutSx}
        >
          <Icon href={leftOut ? svgUndo : svgDismiss} />
          <span data-label aria-hidden="true">{leftOut ? 'Left out · Undo' : 'Leave out'}</span>
        </ButtonBase>
      ) : null}
    </Box>
  )
}

function GroupView({ group, leftOut, canLeaveOut, onToggleLeftOut }: {
  group: StandupGroup
  leftOut: ReadonlySet<string>
  canLeaveOut: boolean
  onToggleLeftOut: (key: string) => void
}) {
  return (
    <Box data-tone={group.key === 'fix' ? 'critical' : undefined} sx={groupSx}>
      <Typography variant="body-sm" render={<h4 />} sx={groupLabelSx}>
        {group.key === 'person'
          ? <Box component="span" aria-hidden="true" sx={avatarSx}>{group.label.charAt(0)}</Box>
          : <Icon href={GROUP_ICONS[group.key]} />}
        {group.label}
        <Box component="span" sx={countSx}>{countGroupEntries(group, leftOut)}</Box>
      </Typography>
      <Box component="ul" sx={rowsSx}>
        {group.entries.map((entry) => (
          <EntryRow
            key={entry.key}
            entry={entry}
            solid={group.key === 'fix'}
            leftOut={leftOut.has(entry.key)}
            canLeaveOut={canLeaveOut}
            onToggleLeftOut={onToggleLeftOut}
          />
        ))}
      </Box>
    </Box>
  )
}

function SectionView({ section, since, leftOut, canLeaveOut, onToggleLeftOut }: {
  section: StandupNotesSection
  since: string
  leftOut: ReadonlySet<string>
  canLeaveOut: boolean
  onToggleLeftOut: (key: string) => void
}) {
  const headingId = useId()
  const tone = getSectionTone(section, leftOut)
  const clear = section.heading === 'Blockers' && tone === 'positive'
  return (
    <Box
      component="section"
      data-section={section.heading}
      data-tone={tone}
      data-empty={section.groups.length === 0 || undefined}
      aria-labelledby={headingId}
      sx={sectionSx}
    >
      <Box sx={sectionHeadSx}>
        <Box component="span" aria-hidden="true" sx={tileSx}>
          <Icon href={clear ? svgCheckmark : SECTION_ICONS[section.heading]} />
        </Box>
        <Typography id={headingId} data-section-heading variant="body-lg" render={<h3 />} tabIndex={-1} sx={headingSx}>{section.heading}</Typography>
        <Typography variant="body-sm" color="text.secondary">{getSectionLead(section, since, leftOut)}</Typography>
      </Box>
      {section.groups.map((group) => (
        <GroupView key={`${group.key}:${group.label}`} group={group} leftOut={leftOut} canLeaveOut={canLeaveOut} onToggleLeftOut={onToggleLeftOut} />
      ))}
    </Box>
  )
}

type StandupNotesScanProps = {
  notes: StandupNotes
  leftOut: ReadonlySet<string>
  /** Lines can be left out of the copy only while the copy is the generated draft: an edit replaces it. */
  canLeaveOut: boolean
  onToggleLeftOut: (key: string) => void
}

/** The notes as they are spoken: a section for each heading, its activities down the left, and a row for each item. */
export function StandupNotesScan({ notes, leftOut, canLeaveOut, onToggleLeftOut }: StandupNotesScanProps) {
  return (
    <Box sx={scanSx}>
      {notes.sections.map((section) => (
        <SectionView
          key={section.heading}
          section={section}
          since={notes.since}
          leftOut={leftOut}
          canLeaveOut={canLeaveOut}
          onToggleLeftOut={onToggleLeftOut}
        />
      ))}
    </Box>
  )
}
