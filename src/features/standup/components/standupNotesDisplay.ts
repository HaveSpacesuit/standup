import type { SxProps, Theme } from '@mui/material'
import type { StandupGroup, StandupGroupKey, StandupHeading, StandupNotesSection } from '../utils/standupNotes'

export type StandupTone = 'accent' | 'info' | 'attention' | 'critical' | 'positive' | 'neutral'

export const SECTION_TONES: Record<StandupHeading, StandupTone> = {
  Yesterday: 'accent',
  Today: 'info',
  'Waiting on': 'attention',
  Blockers: 'critical',
}

const EMPTY_LEADS: Record<StandupHeading, string> = {
  Yesterday: 'Nothing moved since {since}.',
  Today: 'Nothing planned yet.',
  'Waiting on': 'Not waiting on anyone.',
  Blockers: 'Nothing blocking you.',
}

/** What a group's entries are called in a section's one-line summary. */
const GROUP_NOUNS: Partial<Record<StandupGroupKey, string>> = {
  completed: 'completed',
  published: 'published',
  pushed: 'pushed',
  other: 'updated',
  fix: 'to fix',
  wrap: 'to wrap up',
  start: 'to start',
}

export function countGroupEntries(group: StandupGroup, leftOut: ReadonlySet<string>): number {
  return group.entries.filter((entry) => !leftOut.has(entry.key)).length
}

export function countSectionEntries(section: StandupNotesSection, leftOut: ReadonlySet<string>): number {
  return section.groups.reduce((total, group) => total + countGroupEntries(group, leftOut), 0)
}

/** The tone a section takes: blockers turn from red to green once nothing is blocking. */
export function getSectionTone(section: StandupNotesSection, leftOut: ReadonlySet<string>): StandupTone {
  return section.heading === 'Blockers' && countSectionEntries(section, leftOut) === 0 ? 'positive' : SECTION_TONES[section.heading]
}

/** The one line under a section's heading that says what is in it, counting only what the copy will include. */
export function getSectionLead(section: StandupNotesSection, since: string, leftOut: ReadonlySet<string>): string {
  if (section.groups.length === 0) return EMPTY_LEADS[section.heading].replace('{since}', since)
  const total = countSectionEntries(section, leftOut)
  if (total === 0) return 'Everything is left out of the copy'

  const live = section.groups.filter((group) => countGroupEntries(group, leftOut) > 0)
  if (section.heading === 'Waiting on') return `${total} waiting on ${live.map((group) => group.label).join(', ')}`
  if (section.heading === 'Blockers') return `${total} blocked`
  return live.map((group) => `${countGroupEntries(group, leftOut)} ${GROUP_NOUNS[group.key] ?? ''}`.trim()).join(' · ')
}

function toneVars(name: Exclude<StandupTone, 'neutral'>) {
  return {
    '--tone': `var(--stratakit-color-text-${name}-base)`,
    '--tone-solid': `var(--stratakit-color-bg-${name}-base)`,
    '--tone-wash': `color-mix(in srgb, var(--stratakit-color-bg-${name}-base) 12%, var(--stratakit-color-bg-page-base))`,
    '--tone-line': `color-mix(in srgb, var(--stratakit-color-border-${name}-base) 45%, transparent)`,
  }
}

/** Defines the tone properties for every element below that carries a data-tone attribute. */
export const toneScopeSx: SxProps<Theme> = {
  '& [data-tone="accent"]': toneVars('accent'),
  '& [data-tone="info"]': toneVars('info'),
  '& [data-tone="attention"]': toneVars('attention'),
  '& [data-tone="critical"]': toneVars('critical'),
  '& [data-tone="positive"]': toneVars('positive'),
  '& [data-tone="neutral"]': {
    '--tone': 'var(--stratakit-color-text-neutral-secondary)',
    '--tone-solid': 'var(--stratakit-color-bg-mono-base)',
    '--tone-wash': 'var(--stratakit-color-bg-page-depth)',
    '--tone-line': 'var(--stratakit-color-border-neutral-muted)',
  },
}

/** Text on a solid tone background, which keeps its contrast in light and dark. */
export const ON_SOLID_TEXT_COLOR = 'var(--stratakit-color-text-neutral-emphasis)'

export const FOCUS_RING = '2px solid var(--stratakit-color-border-accent-strong)'
