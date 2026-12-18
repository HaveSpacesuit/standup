import svgCalendar from '@stratakit/icons/calendar.svg'
import svgCategory from '@stratakit/icons/category.svg'
import svgChartLine from '@stratakit/icons/chart-line.svg'
import svgFind from '@stratakit/icons/find.svg'
import svgGitMerge from '@stratakit/icons/git-merge.svg'
import svgInspection from '@stratakit/icons/inspection.svg'
import svgScriptStatus from '@stratakit/icons/script-status.svg'
import type { InboxSourceId } from '../utils/inboxPreferences'

export type InboxSourceMeta = {
  label: string
  /** What the source gathers, in the Customize dialog and the More sources panel. */
  description: string
  iconHref: string
  /** The page that owns the items, which the section links to. */
  pageHref: string
  pageLabel: string
  /** What the section says when nothing is waiting. */
  allClear: string
}

export const INBOX_SOURCE_META: Record<InboxSourceId, InboxSourceMeta> = {
  'my-prs': {
    label: 'My pull requests',
    description: 'Where the next move is yours: assigned work items with a failing check, feedback, or a pull request ready to finish, and your other pull requests that need you.',
    iconHref: svgGitMerge,
    pageHref: '#assignments',
    pageLabel: 'My assignments',
    allClear: 'Nothing is waiting on you.',
  },
  'to-review': {
    label: 'To review',
    description: 'Pull requests you are a reviewer on that are ready for you now: checks pass, and anything you commented on has an update.',
    iconHref: svgInspection,
    pageHref: '#pull-requests',
    pageLabel: 'Pull requests',
    allClear: 'No pull request is ready for your review.',
  },
  sprint: {
    label: 'Sprint at risk',
    description: 'Shows when the sprint is projected to miss its scope, with the ideas Sprint recovery suggests.',
    iconHref: svgCalendar,
    pageHref: '#development',
    pageLabel: 'Development',
    allClear: 'The sprint is on track.',
  },
  triage: {
    label: 'Triage',
    description: 'What is new in the inbox view of the Triage page: the items that reached the triage queue since you last opened Triage, none before a first visit. When none are new, it says how many are still to triage or waiting on others. For people who take part in triage.',
    iconHref: svgCategory,
    pageHref: '#triage',
    pageLabel: 'Triage',
    allClear: 'Nothing new in triage.',
  },
  queries: {
    label: 'Queries',
    description: 'Work items that entered your pinned queries since yesterday, so a query you watch can tell you when something new shows up.',
    iconHref: svgFind,
    pageHref: '#queries',
    pageLabel: 'Queries',
    allClear: 'Nothing new in your pinned queries.',
  },
  pipelines: {
    label: 'Pipelines',
    description: 'Watched pipelines whose latest run failed in the last day.',
    iconHref: svgScriptStatus,
    pageHref: '#pipelines',
    pageLabel: 'Pipelines',
    allClear: 'No failed runs in the last day.',
  },
  tests: {
    label: 'Test alerts',
    description: 'Test pipelines whose latest run stands out from their usual results, as Tests flags it: a sharp drop in pass rate, fewer tests than usual, or below the usual range. Reads every pipeline on Tests, so it can take a moment to load.',
    iconHref: svgChartLine,
    pageHref: '#tests',
    pageLabel: 'Tests',
    allClear: 'Every test pipeline is within its usual range.',
  },
}

/** What a section with no items says: the source is not set up, the quick filter matches nothing, or nothing is waiting. */
export function describeInboxEmpty(
  source: InboxSourceId,
  { notSetUp, filtering, allClear }: { notSetUp?: string; filtering?: boolean; allClear?: string },
): string {
  return notSetUp ?? (filtering ? 'Nothing here matches the quick filter.' : allClear ?? INBOX_SOURCE_META[source].allClear)
}

