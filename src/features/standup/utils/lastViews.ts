import type { AppView } from '../hooks/useAppNavigation'

export const REMEMBER_LAST_VIEW_STORAGE_KEY = 'standup:remember-last-view'
export const LAST_PAGE_STORAGE_KEY = 'standup:last-page'
const LAST_VIEW_STORAGE_KEY_PREFIX = 'standup:last-view'

/** Pages with a toolbar View selector. */
export type RememberedViewPage = Extract<AppView, 'assignments' | 'development' | 'qa-activity' | 'triage' | 'backlog' | 'queries' | 'tests' | 'pipelines' | 'pull-requests'>

export function lastViewStorageKey(page: RememberedViewPage): string {
  return `${LAST_VIEW_STORAGE_KEY_PREFIX}:${page}`
}

// Reopening the last view is a convenience, so unavailable or full storage must never break a page.
function readStoredValue(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStoredValue(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // The page keeps working; this choice just isn't remembered.
  }
}

export function loadRememberLastView(): boolean {
  return readStoredValue(REMEMBER_LAST_VIEW_STORAGE_KEY) === 'true'
}

export function saveRememberLastView(rememberLastView: boolean): void {
  writeStoredValue(REMEMBER_LAST_VIEW_STORAGE_KEY, String(rememberLastView))
}

export const START_ON_INBOX_STORAGE_KEY = 'standup:start-on-inbox'

/** Whether opening without a route lands on the Inbox, even when the last page is remembered. */
export function loadStartOnInbox(): boolean {
  return readStoredValue(START_ON_INBOX_STORAGE_KEY) === 'true'
}

export function saveStartOnInbox(startOnInbox: boolean): void {
  writeStoredValue(START_ON_INBOX_STORAGE_KEY, String(startOnInbox))
}

// Keyed by every page, so tsc flags a new page that restoring would otherwise skip.
const RESTORABLE_PAGES: Record<AppView, true> = {
  inbox: true,
  assignments: true,
  development: true,
  'sprint-planning': true,
  'qa-activity': true,
  triage: true,
  queries: true,
  'pull-requests': true,
  backlog: true,
  tests: true,
  pipelines: true,
}

function isRestorablePage(value: string | null): value is AppView {
  return value !== null && Object.hasOwn(RESTORABLE_PAGES, value)
}

export function loadLastPage(): AppView | null {
  const stored = readStoredValue(LAST_PAGE_STORAGE_KEY)
  return isRestorablePage(stored) ? stored : null
}

export function saveLastPage(page: AppView): void {
  writeStoredValue(LAST_PAGE_STORAGE_KEY, page)
}

/** The page's saved view, or null when none is saved or it is no longer one of `views`. */
export function loadLastView<View extends string>(page: RememberedViewPage, views: readonly View[]): View | null {
  const stored = readStoredValue(lastViewStorageKey(page))
  return views.find((view) => view === stored) ?? null
}

export function saveLastView(page: RememberedViewPage, view: string): void {
  writeStoredValue(lastViewStorageKey(page), view)
}

export const ASSIGNMENTS_DONE_WINDOW_STORAGE_KEY = 'standup:assignments-done-window'

/** How far back My assignments lists finished items, or null when none is saved or it is no longer one of `windows`. Kept whether or not the last view is remembered. */
export function loadAssignmentsDoneWindow<Choice extends string>(windows: readonly Choice[]): Choice | null {
  const stored = readStoredValue(ASSIGNMENTS_DONE_WINDOW_STORAGE_KEY)
  return windows.find((choice) => choice === stored) ?? null
}

export function saveAssignmentsDoneWindow(choice: string): void {
  writeStoredValue(ASSIGNMENTS_DONE_WINDOW_STORAGE_KEY, choice)
}

export const ASSIGNMENTS_COLLAPSED_GROUPS_STORAGE_KEY = 'standup:assignments-collapsed-groups'

/** The My assignments groups left collapsed, limited to `groups` so one a view no longer has is dropped. Kept whether or not the last view is remembered. */
export function loadAssignmentsCollapsedGroups<Group extends string>(groups: readonly Group[]): ReadonlySet<Group> {
  const stored = readStoredValue(ASSIGNMENTS_COLLAPSED_GROUPS_STORAGE_KEY)
  if (stored === null) {
    return new Set()
  }
  try {
    const parsed: unknown = JSON.parse(stored)
    return new Set(Array.isArray(parsed) ? groups.filter((group) => parsed.includes(group)) : [])
  } catch {
    return new Set()
  }
}

export function saveAssignmentsCollapsedGroups(groups: Iterable<string>): void {
  writeStoredValue(ASSIGNMENTS_COLLAPSED_GROUPS_STORAGE_KEY, JSON.stringify([...groups]))
}

const ASSIGNMENTS_VISIT_STORAGE_KEY_PREFIX = 'standup:assignments-visit'

export function assignmentsVisitStorageKey(teamId: string): string {
  return `${ASSIGNMENTS_VISIT_STORAGE_KEY_PREFIX}:${teamId}`
}

/** The team's saved My assignments visit, as the text saved; null when none is. */
export function loadAssignmentsVisit(teamId: string): string | null {
  return readStoredValue(assignmentsVisitStorageKey(teamId))
}

export function saveAssignmentsVisit(teamId: string, visit: string): void {
  writeStoredValue(assignmentsVisitStorageKey(teamId), visit)
}
