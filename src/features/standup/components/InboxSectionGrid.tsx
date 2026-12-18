import type { ReactNode } from 'react'
import { Box } from '@mui/material'
import type { InboxLayout } from '../utils/inboxPreferences'

/** Lays sections out one under another, or as cards that share a row's height. */
export function InboxSectionGrid({ layout, children }: { layout: InboxLayout; children: ReactNode }) {
  return (
    <Box
      sx={layout === 'cards'
        ? { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 440px), 1fr))', gap: 2 }
        : { display: 'grid', gap: 2 }}
    >
      {children}
    </Box>
  )
}
