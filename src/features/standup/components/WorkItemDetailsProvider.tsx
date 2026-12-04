import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { WorkItemPreviewSource } from '../hooks/useWorkItemPreview'
import { getItemKey, isEditableWorkItem, type EditableWorkItem } from '../utils/workItemEditing'
import { WorkItemDetailsDialog } from './WorkItemDetailsDialog'
import { WorkItemDetailsContext, type WorkItemDetailsApi, type WorkItemDetailsItem } from './workItemDetailsContext'
import { prepareFocusRestore } from './workItemEditingContext'

type OpenDetails = {
  item: WorkItemDetailsItem
  opener: HTMLElement
  /** Taken when the dialog opens, so focus still finds the item's neighbour if an edit moves the item off the list. */
  restoreNeighbour: () => void
}

/**
 * Gives the cards inside it a View button that opens the item's details in a dialog, read from `source`. Without a
 * source there is no button. The dialog closes when `scope`, such as the team, changes; it stays open when the source
 * only refreshes, so a reload does not close the details being read.
 */
export function WorkItemDetailsProvider({ source, scope, children }: {
  source: WorkItemPreviewSource | null
  scope: string
  children: ReactNode
}) {
  const [state, setState] = useState<{ scope: string; open: OpenDetails | null }>({ scope, open: null })
  if (state.scope !== scope || (state.open && !source)) setState({ scope, open: null })
  const { open } = state
  const restoreFocus = useRef<(() => void) | null>(null)
  const hasSource = source !== null

  const api = useMemo<WorkItemDetailsApi | null>(() => hasSource
    ? {
        open: (item: EditableWorkItem, opener: HTMLElement) => {
          const { workItemUrl } = item
          if (!workItemUrl || !isEditableWorkItem(item)) return
          const restoreNeighbour = prepareFocusRestore(getItemKey(item))
          setState((current) => ({ ...current, open: { item: { ...item, workItemUrl }, opener, restoreNeighbour } }))
        },
      }
    : null, [hasSource])

  const close = () => {
    if (!open) return
    const { opener, restoreNeighbour } = open
    restoreFocus.current = () => {
      // The dialog's focus trap has put focus back on the button that opened it, unless the browser never focused it on click
      // or the card has since moved.
      const active = document.activeElement
      if (opener.isConnected && (!active || active === document.body)) opener.focus()
      restoreNeighbour()
    }
    setState((current) => ({ ...current, open: null }))
  }

  // After the dialog has unmounted, so this runs once its focus trap has restored focus.
  useEffect(() => {
    if (open) return
    restoreFocus.current?.()
    restoreFocus.current = null
  }, [open])

  return (
    <WorkItemDetailsContext.Provider value={api}>
      {children}
      {open && source
        ? <WorkItemDetailsDialog key={getItemKey(open.item)} item={open.item} source={source} onClose={close} />
        : null}
    </WorkItemDetailsContext.Provider>
  )
}
