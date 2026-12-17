import { useCallback, useEffect, useRef, useState } from 'react'
import {
  DEFAULT_INBOX_PREFERENCES,
  loadInboxHidden,
  loadInboxPreferences,
  saveInboxHidden,
  saveInboxPreferences,
  type InboxHidden,
  type InboxPreferences,
} from '../utils/inboxPreferences'

/** What the Inbox shows, kept in this browser. The app holds it so the sources that are off are never read. */
export function useInboxPreferences() {
  const [preferences, setPreferences] = useState(loadInboxPreferences)
  const saved = useRef(preferences)
  useEffect(() => {
    if (saved.current === preferences) return
    saved.current = preferences
    saveInboxPreferences(preferences)
  }, [preferences])

  const update = useCallback((change: (current: InboxPreferences) => InboxPreferences) => setPreferences(change), [])
  const reset = useCallback(() => setPreferences(DEFAULT_INBOX_PREFERENCES), [])
  return { preferences, update, reset }
}

/** The items the user dismissed or snoozed, kept in this browser. */
export function useInboxHidden() {
  const [hidden, setHidden] = useState<InboxHidden>(() => loadInboxHidden())
  const saved = useRef(hidden)
  useEffect(() => {
    if (saved.current === hidden) return
    saved.current = hidden
    saveInboxHidden(hidden)
  }, [hidden])

  const update = useCallback((change: (current: InboxHidden) => InboxHidden) => setHidden(change), [])
  return { hidden, update }
}
