import svgCalendar from '@stratakit/icons/calendar.svg'
import svgCheckmark from '@stratakit/icons/checkmark.svg'
import svgHourglass from '@stratakit/icons/hourglass.svg'
import { LOAD_LABEL_TEXT, type LoadLabel } from '../utils/sprintRecovery'
import type { SprintRecoveryLane } from '../utils/sprintRecoveryInput'
import type { AttentionBarFacet } from './AttentionBar'
import type { LaneNote } from './KanbanBoardGrid'

/** Needs attention facets that pick out lanes (developers) rather than cards. */
export type LaneFacetKey = 'room' | 'full'

const DEVELOPER_NOUN = ['developer', 'developers'] as const

export const LANE_FACETS: readonly AttentionBarFacet<LaneFacetKey>[] = [
  {
    key: 'room',
    label: 'Can take work',
    tone: 'positive',
    description: 'Developers who are wrapping up or have room, compared with an even share of what is left in the sprint.',
    itemNoun: DEVELOPER_NOUN,
  },
  {
    key: 'full',
    label: 'Full plate',
    tone: 'neutral',
    description: 'Developers whose open work is well beyond an even share of what is left in the sprint.',
    itemNoun: DEVELOPER_NOUN,
  },
]

export function isLaneFacetKey(key: string | null): key is LaneFacetKey {
  return key === 'room' || key === 'full'
}

export function laneMatchesFacet(label: LoadLabel | null, facet: LaneFacetKey): boolean {
  return facet === 'room' ? label === 'wrapping-up' || label === 'has-room' : label === 'full-plate'
}

const LABEL_NOTES: Record<LoadLabel, Pick<LaneNote, 'tone' | 'iconHref' | 'description'>> = {
  'wrapping-up': { tone: 'positive', iconHref: svgCheckmark, description: 'Little open work left, and none of it not started: about ready for the next job.' },
  'has-room': { tone: 'positive', iconHref: svgCheckmark, description: 'Less open work than an even share of what is left in the sprint.' },
  'full-plate': { tone: 'neutral', iconHref: svgHourglass, description: 'More open work than an even share of what is left in the sprint.' },
}

/** The neutral lines under a developer's name: when they are out, and how their queue compares with the team's. */
export function getLaneAvailabilityNotes(lane: SprintRecoveryLane | undefined): LaneNote[] {
  if (!lane) {
    return []
  }

  const notes: LaneNote[] = []
  if (lane.daysOff) {
    notes.push({
      key: 'days-off',
      label: lane.daysOff,
      tone: 'neutral',
      iconHref: svgCalendar,
      description: 'From the sprint’s days off in Azure DevOps.',
    })
  }
  if (lane.label) {
    notes.push({ key: lane.label, label: LOAD_LABEL_TEXT[lane.label], ...LABEL_NOTES[lane.label] })
  }
  return notes
}
