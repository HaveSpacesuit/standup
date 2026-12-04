import { createContext, useContext } from 'react'
import { type EditableWorkItem } from '../utils/workItemEditing'

/** A work item the details dialog can show: the URL that identifies it is always known. */
export type WorkItemDetailsItem = EditableWorkItem & { workItemUrl: string }

export type WorkItemDetailsApi = {
  /** Opens the item's details, which return focus to `opener` once closed. Ignores items that are not work items. */
  open: (item: EditableWorkItem, opener: HTMLElement) => void
}

export const WorkItemDetailsContext = createContext<WorkItemDetailsApi | null>(null)

/** Opens an item's details dialog; null outside a WorkItemDetailsProvider, and where it has no source to read them from. */
export function useWorkItemDetails(): WorkItemDetailsApi | null {
  return useContext(WorkItemDetailsContext)
}
