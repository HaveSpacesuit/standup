import { useCallback, useEffect, useState, type RefObject } from 'react'
import { loadLastPage, loadRememberLastView, loadStartOnInbox, saveLastPage } from '../utils/lastViews'

export type AppView = 'inbox' | 'assignments' | 'development' | 'sprint-planning' | 'qa-activity' | 'triage' | 'backlog' | 'queries' | 'tests' | 'pipelines' | 'pull-requests'

const APP_TITLE = 'ADO Team Explorer'

// The page names the navigation rail shows; typed per view so a new page can't ship without a window title.
const APP_VIEW_LABELS: Record<AppView, string> = {
  inbox: 'Inbox',
  assignments: 'My assignments',
  development: 'Development',
  'sprint-planning': 'Sprint planning',
  'qa-activity': 'Quality Assurance',
  triage: 'Triage',
  queries: 'Queries',
  'pull-requests': 'Pull requests',
  backlog: 'Backlog',
  tests: 'Tests',
  pipelines: 'Pipelines',
}

export function getAppViewTitle(view: AppView, teamDisplayName?: string): string {
  return `${APP_TITLE} | ${teamDisplayName ? `${teamDisplayName} | ` : ''}${APP_VIEW_LABELS[view]}`
}

type UseAppNavigationArgs = {
  patConfigured: boolean
  teamDisplayName?: string
  memberFilterOptions: string[]
  selectedMemberFilter: string
  onMemberFilterChange: (memberLabel: string) => void
  quickFilterInputRefs: Partial<Record<AppView, RefObject<HTMLInputElement | null>>>
}

type UseAppNavigationResult = {
  activeView: AppView
  onMemberFilterCycle: (direction: -1 | 1) => void
}

function getViewFromHash(hash: string): AppView {
  if (!hash) {
    // The Inbox is where everyone lands unless they chose to reopen the last page.
    if (loadStartOnInbox() || !loadRememberLastView()) return 'inbox'
    return loadLastPage() ?? 'inbox'
  }

  if (hash === '#inbox') {
    return 'inbox'
  }

  if (hash === '#assignments') {
    return 'assignments'
  }

  if (hash === '#tests') {
    return 'tests'
  }
  if (hash === '#pipelines') {
    return 'pipelines'
  }

  if (hash === '#pull-requests') {
    return 'pull-requests'
  }

  if (hash === '#qa-activity') {
    return 'qa-activity'
  }

  if (hash === '#backlog') {
    return 'backlog'
  }
  if (hash === '#queries') {
    return 'queries'
  }
  if (hash === '#triage') {
    return 'triage'
  }

  if (hash === '#development') {
    return 'development'
  }

  if (hash === '#sprint-planning') {
    return 'sprint-planning'
  }

  return 'inbox'
}

/** Tracks the URL-hash-driven active page, independent of the rest of the navigation
 * wiring, so other hooks (e.g. gating the QA data fetch) can read it without a dependency cycle. */
export function useActiveAppView(): AppView {
  const [activeView, setActiveView] = useState<AppView>(() => getViewFromHash(window.location.hash))

  useEffect(() => {
    const handleHashChange = () => {
      const view = getViewFromHash(window.location.hash)
      // Give both navigation readers the same explicit route after restoring a saved page.
      if (!window.location.hash && !loadStartOnInbox() && loadRememberLastView() && loadLastPage()) {
        window.history.replaceState(window.history.state, '', `#${view}`)
      }
      setActiveView(view)
      saveLastPage(view)
    }

    handleHashChange()
    window.addEventListener('hashchange', handleHashChange)

    return () => {
      window.removeEventListener('hashchange', handleHashChange)
    }
  }, [])

  return activeView
}

export function useAppNavigation({
  patConfigured,
  teamDisplayName,
  memberFilterOptions,
  selectedMemberFilter,
  onMemberFilterChange,
  quickFilterInputRefs,
}: UseAppNavigationArgs): UseAppNavigationResult {
  const activeView = useActiveAppView()

  const onMemberFilterCycle = useCallback((direction: -1 | 1) => {
    if (!patConfigured || memberFilterOptions.length === 0) {
      return
    }

    const cycleValues = ['', ...memberFilterOptions]
    const currentIndex = cycleValues.indexOf(selectedMemberFilter)
    const safeCurrentIndex = currentIndex === -1 ? 0 : currentIndex
    const nextIndex = (safeCurrentIndex + direction + cycleValues.length) % cycleValues.length
    onMemberFilterChange(cycleValues[nextIndex])
  }, [memberFilterOptions, onMemberFilterChange, patConfigured, selectedMemberFilter])

  useEffect(() => {
    document.title = getAppViewTitle(activeView, teamDisplayName)
  }, [activeView, teamDisplayName])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      const tagName = target?.tagName?.toLowerCase()
      const isTypingTarget =
        tagName === 'input'
        || tagName === 'textarea'
        || target?.isContentEditable === true

      const isFindShortcut = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f'
      // "/" is the familiar search key on the web; Shift is allowed because some layouts need it to type "/".
      const isSlashShortcut = event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey
      const isShortcut = isFindShortcut || isSlashShortcut
      if (!isShortcut) {
        const isCycleUpShortcut = event.ctrlKey && !event.altKey && !event.metaKey && event.key === 'ArrowUp'
        const isCycleDownShortcut = event.ctrlKey && !event.altKey && !event.metaKey && event.key === 'ArrowDown'

        if (activeView === 'development' && !isTypingTarget && (isCycleUpShortcut || isCycleDownShortcut)) {
          event.preventDefault()
          onMemberFilterCycle(isCycleUpShortcut ? -1 : 1)
        }

        return
      }

      if (isTypingTarget) {
        return
      }

      const quickFilterInput = quickFilterInputRefs[activeView]?.current
      const activeModal = document.querySelector('[aria-modal="true"]')
      if (quickFilterInput && (!activeModal || activeModal.contains(quickFilterInput))) {
        quickFilterInput.focus()
        if (document.activeElement === quickFilterInput) {
          event.preventDefault()
          quickFilterInput.select()
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [activeView, onMemberFilterCycle, quickFilterInputRefs])

  return {
    activeView,
    onMemberFilterCycle,
  }
}
